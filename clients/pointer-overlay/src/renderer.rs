//! Rasterizador vetorial ultra-leve (`tiny-skia` + `ab_glyph`) para os marcadores de apontar.
//! Gera um buffer BGRA com alpha pré-multiplicado pronto para `UpdateLayeredWindow` (0% GPU 3D).

#![cfg_attr(not(windows), allow(dead_code))]

use std::sync::OnceLock;

use ab_glyph::{Font, FontVec, PxScale, ScaleFont};
use tiny_skia::{Color, FillRule, Paint, Path, PathBuilder, Pixmap, Stroke, Transform};

use crate::protocol::{ActiveMarker, Rgb};

static UI_FONT: OnceLock<Option<FontVec>> = OnceLock::new();

fn load_system_font() -> Option<&'static FontVec> {
    UI_FONT
        .get_or_init(|| {
            let candidates: &[&str] = if cfg!(windows) {
                &[
                    r"C:\Windows\Fonts\seguisb.ttf",
                    r"C:\Windows\Fonts\segoeui.ttf",
                    r"C:\Windows\Fonts\arialbd.ttf",
                    r"C:\Windows\Fonts\arial.ttf",
                ]
            } else {
                &[
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
                    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
                ]
            };
            for path in candidates {
                if let Ok(bytes) = std::fs::read(path) {
                    if let Ok(font) = FontVec::try_from_vec(bytes) {
                        return Some(font);
                    }
                }
            }
            None
        })
        .as_ref()
}

#[derive(Debug, Clone, Copy)]
pub struct DirtyRect {
    pub x0: u32,
    pub y0: u32,
    pub x1: u32,
    pub y1: u32,
}

fn clear_rect_rgba(pixmap: &mut Pixmap, rect: DirtyRect) {
    let pw = pixmap.width();
    let ph = pixmap.height();
    let x0 = rect.x0.min(pw);
    let x1 = rect.x1.min(pw);
    let y0 = rect.y0.min(ph);
    let y1 = rect.y1.min(ph);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let stride = (pw as usize) * 4;
    let row_bytes = ((x1 - x0) as usize) * 4;
    let data = pixmap.data_mut();
    for y in y0..y1 {
        let start = (y as usize) * stride + (x0 as usize) * 4;
        data[start..start + row_bytes].fill(0);
    }
}

/// Reutiliza um `Pixmap` persistente limpando apenas os retângulos sujos do frame anterior
/// e retorna os novos retângulos sujos desenhados neste frame.
pub fn render_markers_into_pixmap(
    pixmap: &mut Pixmap,
    prev_dirty: &[DirtyRect],
    scale_factor: f32,
    markers: &[ActiveMarker],
    now_ms: u64,
) -> Vec<DirtyRect> {
    for &rect in prev_dirty {
        clear_rect_rgba(pixmap, rect);
    }

    let width = pixmap.width();
    let height = pixmap.height();
    let scale = scale_factor.clamp(0.75, 3.0);
    let pad_x = (220.0 * scale).ceil() as i32;
    let pad_top = (110.0 * scale).ceil() as i32;
    let pad_bottom = (130.0 * scale).ceil() as i32;

    let mut curr_dirty = Vec::with_capacity(markers.len());
    for marker in markers {
        let alpha = marker.opacity(now_ms);
        if alpha <= 0.005 {
            continue;
        }
        let cx = (marker.x * width as f32).clamp(24.0, (width as f32 - 24.0).max(24.0));
        let cy = (marker.y * height as f32).clamp(24.0, (height as f32 - 24.0).max(24.0));
        let progress = marker.progress(now_ms);

        draw_single_marker(
            pixmap,
            cx,
            cy,
            scale,
            marker.color,
            &marker.from,
            progress,
            alpha,
        );

        let icx = cx.round() as i32;
        let icy = cy.round() as i32;
        curr_dirty.push(DirtyRect {
            x0: (icx - pad_x).max(0) as u32,
            y0: (icy - pad_top).max(0) as u32,
            x1: (icx + pad_x).max(0).min(width as i32) as u32,
            y1: (icy + pad_bottom).max(0).min(height as i32) as u32,
        });
    }
    curr_dirty
}

/// Rasteriza todos os marcadores ativos em um `Pixmap` RGBA (pré-multiplicado) do tamanho do monitor.
#[allow(dead_code)]
pub fn render_markers_rgba(
    width: u32,
    height: u32,
    scale_factor: f32,
    markers: &[ActiveMarker],
    now_ms: u64,
) -> Option<Pixmap> {
    if width == 0 || height == 0 {
        return None;
    }
    let mut pixmap = Pixmap::new(width, height)?;
    let scale = scale_factor.clamp(0.75, 3.0);

    for marker in markers {
        let alpha = marker.opacity(now_ms);
        if alpha <= 0.005 {
            continue;
        }
        let cx = (marker.x * width as f32).clamp(24.0, (width as f32 - 24.0).max(24.0));
        let cy = (marker.y * height as f32).clamp(24.0, (height as f32 - 24.0).max(24.0));
        let progress = marker.progress(now_ms);

        draw_single_marker(
            &mut pixmap,
            cx,
            cy,
            scale,
            marker.color,
            &marker.from,
            progress,
            alpha,
        );
    }

    Some(pixmap)
}

#[allow(clippy::too_many_arguments)]
fn draw_single_marker(
    pixmap: &mut Pixmap,
    cx: f32,
    cy: f32,
    scale: f32,
    rgb: Rgb,
    from: &str,
    progress: f32,
    alpha: f32,
) {
    // 1. Onda expansiva discreta (1 pulso suave)
    let wave_cycle = (progress * 1.8) % 1.0;
    let wave_radius = (8.5 + wave_cycle * 14.5) * scale;
    let wave_alpha = ((1.0 - wave_cycle) * 0.45 * alpha).clamp(0.0, 1.0);
    if wave_alpha > 0.01 {
        stroke_circle(
            pixmap,
            cx,
            cy,
            wave_radius,
            Color::from_rgba(0.0, 0.0, 0.0, wave_alpha * 0.55).unwrap(),
            2.4 * scale,
        );
        stroke_circle(
            pixmap,
            cx,
            cy,
            wave_radius,
            Color::from_rgba(
                rgb.r as f32 / 255.0,
                rgb.g as f32 / 255.0,
                rgb.b as f32 / 255.0,
                wave_alpha,
            )
            .unwrap(),
            1.4 * scale,
        );
    }

    // 2. Anel discreto de alta legibilidade (sem poluir o HUD do jogo)
    let outer_r = 8.5 * scale;
    fill_circle(
        pixmap,
        cx,
        cy,
        outer_r,
        Color::from_rgba(
            rgb.r as f32 / 255.0,
            rgb.g as f32 / 255.0,
            rgb.b as f32 / 255.0,
            0.14 * alpha,
        )
        .unwrap(),
    );
    stroke_circle(
        pixmap,
        cx,
        cy,
        outer_r,
        Color::from_rgba(0.0, 0.0, 0.0, 0.78 * alpha).unwrap(),
        3.0 * scale,
    );
    stroke_circle(
        pixmap,
        cx,
        cy,
        outer_r,
        Color::from_rgba(
            rgb.r as f32 / 255.0,
            rgb.g as f32 / 255.0,
            rgb.b as f32 / 255.0,
            0.95 * alpha,
        )
        .unwrap(),
        1.7 * scale,
    );

    // 3. Ponto central fino de precisão
    fill_circle(
        pixmap,
        cx,
        cy,
        3.2 * scale,
        Color::from_rgba(0.0, 0.0, 0.0, 0.82 * alpha).unwrap(),
    );
    fill_circle(
        pixmap,
        cx,
        cy,
        2.1 * scale,
        Color::from_rgba(
            rgb.r as f32 / 255.0,
            rgb.g as f32 / 255.0,
            rgb.b as f32 / 255.0,
            alpha,
        )
        .unwrap(),
    );

    // 4. Pílula compacta com o nome de quem está apontando
    let label = from.trim();
    if !label.is_empty() {
        draw_sender_pill(pixmap, cx, cy, scale, rgb, label, alpha);
    }
}

fn draw_sender_pill(
    pixmap: &mut Pixmap,
    cx: f32,
    cy: f32,
    scale: f32,
    rgb: Rgb,
    label: &str,
    alpha: f32,
) {
    let Some(font) = load_system_font() else {
        return;
    };

    let font_px = 11.5 * scale;
    let px_scale = PxScale::from(font_px);
    let scaled = font.as_scaled(px_scale);

    // Medir largura do texto
    let mut text_w = 0.0_f32;
    let mut prev_glyph = None;
    for ch in label.chars() {
        let gid = font.glyph_id(ch);
        if let Some(prev) = prev_glyph {
            text_w += scaled.kern(prev, gid);
        }
        text_w += scaled.h_advance(gid);
        prev_glyph = Some(gid);
    }

    let pad_x = 7.5 * scale;
    let pad_y = 2.5 * scale;
    let pill_w = (text_w + pad_x * 2.0).max(24.0 * scale);
    let pill_h = (scaled.ascent() - scaled.descent() + pad_y * 2.0).max(17.0 * scale);
    let radius = pill_h * 0.5;

    let max_x = pixmap.width() as f32 - pill_w - 8.0 * scale;
    let pill_x = (cx - pill_w * 0.5).clamp(8.0 * scale, max_x.max(8.0 * scale));
    let below_y = cy + 16.0 * scale;
    let pill_y = if below_y + pill_h + 8.0 * scale <= pixmap.height() as f32 {
        below_y
    } else {
        (cy - 16.0 * scale - pill_h).max(8.0 * scale)
    };

    if let Some(pill_path) = rounded_rect_path(pill_x, pill_y, pill_w, pill_h, radius) {
        let mut bg = Paint::default();
        bg.set_color(Color::from_rgba(0.06, 0.07, 0.09, 0.84 * alpha).unwrap());
        bg.anti_alias = true;
        pixmap.fill_path(&pill_path, &bg, FillRule::Winding, Transform::identity(), None);

        let mut border = Paint::default();
        border.set_color(
            Color::from_rgba(
                rgb.r as f32 / 255.0,
                rgb.g as f32 / 255.0,
                rgb.b as f32 / 255.0,
                0.72 * alpha,
            )
            .unwrap(),
        );
        border.anti_alias = true;
        let stroke = Stroke {
            width: 1.0 * scale,
            ..Stroke::default()
        };
        pixmap.stroke_path(&pill_path, &border, &stroke, Transform::identity(), None);
    }

    // Rasterizar cada glifo com alpha pré-multiplicado em branco nítido sobre a pílula
    let baseline_y = pill_y + pad_y + scaled.ascent();
    let mut pen_x = pill_x + pad_x;
    let mut prev_gid = None;
    let pw = pixmap.width() as i32;
    let ph = pixmap.height() as i32;
    let pixels = pixmap.data_mut();

    for ch in label.chars() {
        let gid = font.glyph_id(ch);
        if let Some(prev) = prev_gid {
            pen_x += scaled.kern(prev, gid);
        }
        let glyph = gid.with_scale_and_position(px_scale, ab_glyph::point(pen_x, baseline_y));
        if let Some(outlined) = font.outline_glyph(glyph) {
            let bb = outlined.px_bounds();
            let gx0 = bb.min.x.floor() as i32;
            let gy0 = bb.min.y.floor() as i32;
            outlined.draw(|x, y, cov| {
                let px = gx0 + x as i32;
                let py = gy0 + y as i32;
                if px < 0 || py < 0 || px >= pw || py >= ph {
                    return;
                }
                let src_a = (cov * alpha).clamp(0.0, 1.0);
                if src_a <= 0.004 {
                    return;
                }
                let idx = ((py * pw + px) * 4) as usize;
                let inv_a = 1.0 - src_a;
                // Source-over em RGBA pré-multiplicado (texto branco = (src_a, src_a, src_a, src_a))
                let sr = src_a * 255.0;
                pixels[idx] = (sr + pixels[idx] as f32 * inv_a).min(255.0) as u8;
                pixels[idx + 1] = (sr + pixels[idx + 1] as f32 * inv_a).min(255.0) as u8;
                pixels[idx + 2] = (sr + pixels[idx + 2] as f32 * inv_a).min(255.0) as u8;
                pixels[idx + 3] = (sr + pixels[idx + 3] as f32 * inv_a).min(255.0) as u8;
            });
        }
        pen_x += scaled.h_advance(gid);
        prev_gid = Some(gid);
    }
}

fn rounded_rect_path(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<Path> {
    let r = r.min(w * 0.5).min(h * 0.5);
    let k = 0.552_284_8 * r;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    pb.finish()
}

fn fill_circle(pixmap: &mut Pixmap, cx: f32, cy: f32, radius: f32, color: Color) {
    let Some(path) = PathBuilder::from_circle(cx, cy, radius) else {
        return;
    };
    let mut paint = Paint::default();
    paint.set_color(color);
    paint.anti_alias = true;
    pixmap.fill_path(&path, &paint, FillRule::Winding, Transform::identity(), None);
}

fn stroke_circle(pixmap: &mut Pixmap, cx: f32, cy: f32, radius: f32, color: Color, width: f32) {
    let Some(path) = PathBuilder::from_circle(cx, cy, radius) else {
        return;
    };
    let mut paint = Paint::default();
    paint.set_color(color);
    paint.anti_alias = true;
    let stroke = Stroke {
        width,
        ..Stroke::default()
    };
    pixmap.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
}

/// Converte pixels RGBA pré-multiplicados do `tiny-skia` para BGRA apenas dentro de um `DirtyRect`.
#[cfg(windows)]
pub fn rgba_to_bgra_rect(rgba: &[u8], bgra_out: &mut [u8], width: u32, height: u32, rect: DirtyRect) {
    let x0 = rect.x0.min(width);
    let x1 = rect.x1.min(width);
    let y0 = rect.y0.min(height);
    let y1 = rect.y1.min(height);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let stride = (width as usize) * 4;
    let row_bytes = ((x1 - x0) as usize) * 4;
    for y in y0..y1 {
        let start = (y as usize) * stride + (x0 as usize) * 4;
        let (src_chunks, _) = rgba[start..start + row_bytes].as_chunks::<4>();
        let (dst_chunks, _) = bgra_out[start..start + row_bytes].as_chunks_mut::<4>();
        for (src, dst) in src_chunks.iter().zip(dst_chunks.iter_mut()) {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = src[3];
        }
    }
}

/// Converte pixels RGBA pré-multiplicados do `tiny-skia` para BGRA (ordem esperada pelo Win32 DIB).
#[cfg(windows)]
#[allow(dead_code)]
pub fn rgba_to_bgra_into(rgba: &[u8], bgra_out: &mut [u8]) {
    let (src_chunks, _) = rgba.as_chunks::<4>();
    let (dst_chunks, _) = bgra_out.as_chunks_mut::<4>();
    for (src, dst) in src_chunks.iter().zip(dst_chunks.iter_mut()) {
        dst[0] = src[2]; // B
        dst[1] = src[1]; // G
        dst[2] = src[0]; // R
        dst[3] = src[3]; // A
    }
}
