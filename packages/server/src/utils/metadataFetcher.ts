import { Parser } from 'htmlparser2';
import { safeFetch } from './ssrf.js';

export interface UrlMetadata {
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  url: string;
  /** Set when the URL itself is a direct media resource (image/video/audio) */
  contentType?: string;
  /** Extracted from og:image:width — only present for HTML pages with OG tags */
  imageWidth?: number;
  /** Extracted from og:image:height — only present for HTML pages with OG tags */
  imageHeight?: number;
}

export function extractHtmlMetadata(html: string, url: string): UrlMetadata {
  const metaByProperty = new Map<string, string>();
  const metaByName = new Map<string, string>();
  let titleText = '';
  let inTitle = false;
  let hasTitle = false;
  let svgDepth = 0;

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (name === 'svg') {
          svgDepth += 1;
          return;
        }
        if (name === 'title' && svgDepth === 0 && !hasTitle) {
          inTitle = true;
          return;
        }
        if (name === 'meta') {
          const content = attribs.content;
          if (content === undefined) return;
          const prop = attribs.property;
          if (prop && !metaByProperty.has(prop)) {
            metaByProperty.set(prop, content);
          }
          const metaName = attribs.name;
          if (metaName && !metaByName.has(metaName)) {
            metaByName.set(metaName, content);
          }
        }
      },
      ontext(text) {
        if (inTitle) {
          titleText += text;
        }
      },
      onclosetag(name) {
        if (name === 'title' && inTitle) {
          inTitle = false;
          hasTitle = true;
        } else if (name === 'svg' && svgDepth > 0) {
          svgDepth -= 1;
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );

  parser.write(html);
  parser.end();

  const rawWidth = metaByProperty.get('og:image:width');
  const rawHeight = metaByProperty.get('og:image:height');
  const parsedWidth = rawWidth ? parseInt(rawWidth, 10) : NaN;
  const parsedHeight = rawHeight ? parseInt(rawHeight, 10) : NaN;

  return {
    title: metaByProperty.get('og:title') || titleText || null,
    description: metaByProperty.get('og:description') || metaByName.get('description') || null,
    image: metaByProperty.get('og:image') || null,
    siteName: metaByProperty.get('og:site_name') || null,
    url,
    imageWidth: Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : undefined,
    imageHeight: Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : undefined,
  };
}

export async function fetchUrlMetadata(url: string): Promise<UrlMetadata | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await safeFetch(url, {
      headers: {
        'User-Agent': 'BackspaceBot/1.0',
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return null;
    }

    // If the response is a direct media file (image/video/audio), return early
    // with the content type — don't try to parse it as HTML
    const responseContentType = response.headers.get('content-type') ?? '';
    if (responseContentType.startsWith('image/') || responseContentType.startsWith('video/') || responseContentType.startsWith('audio/')) {
      return { title: null, description: null, image: null, siteName: null, url, contentType: responseContentType };
    }

    // Early exit if Content-Length > 512KB
    const contentLength = parseInt(response.headers.get('content-length') ?? '0', 10);
    if (contentLength > 512_000) {
      return null;
    }

    // Stream-read the body with a hard 512KB byte limit to prevent OOM from chunked responses
    if (!response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    let bytesRead = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.length;
      if (bytesRead > 512_000) {
        reader.cancel();
        break;
      }
      html += decoder.decode(value, { stream: true });
    }
    html += decoder.decode(); // flush remaining

    return extractHtmlMetadata(html, url);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
