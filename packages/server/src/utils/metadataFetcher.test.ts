import { describe, expect, it } from 'vitest';
import { extractHtmlMetadata } from './metadataFetcher.js';

describe('extractHtmlMetadata', () => {
  it('extracts OpenGraph metadata and decodes HTML entities', () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>Fallback &amp; Title</title>
          <meta property="og:title" content="Rock &amp; Roll &quot;Live&quot;">
          <meta property="og:description" content="Desc &lt;1&gt; &amp; &#39;2&#39;">
          <meta property="og:image" content="https://cdn.example/img.png?a=1&amp;b=2">
          <meta property="og:site_name" content="Example Site">
          <meta property="og:image:width" content="1200">
          <meta property="og:image:height" content="630">
        </head>
        <body><h1>Hello</h1></body>
      </html>`;

    expect(extractHtmlMetadata(html, 'https://example.com/post')).toEqual({
      title: 'Rock & Roll "Live"',
      description: "Desc <1> & '2'",
      image: 'https://cdn.example/img.png?a=1&b=2',
      siteName: 'Example Site',
      url: 'https://example.com/post',
      imageWidth: 1200,
      imageHeight: 630,
    });
  });

  it('falls back to <title> and meta[name="description"] and ignores SVG titles/scripts/comments', () => {
    const html = `<html>
      <head>
        <!-- <meta property="og:title" content="Commented Out"> -->
        <script>const s = '<meta property="og:title" content="Inside Script"><title>Bad</title>';</script>
        <TITLE>Page &mdash; Title</TITLE>
        <META NAME="description" CONTENT="Standard description">
        <meta property="og:image:width" content="not-a-number">
        <meta property="og:image:height" content="-5">
      </head>
      <body>
        <svg><title>Icon Title</title></svg>
      </body>
    </html>`;

    expect(extractHtmlMetadata(html, 'https://example.com')).toEqual({
      title: 'Page — Title',
      description: 'Standard description',
      image: null,
      siteName: null,
      url: 'https://example.com',
      imageWidth: undefined,
      imageHeight: undefined,
    });
  });

  it('returns null fields when HTML has no metadata', () => {
    expect(extractHtmlMetadata('<html><body>plain</body></html>', 'https://example.com')).toEqual({
      title: null,
      description: null,
      image: null,
      siteName: null,
      url: 'https://example.com',
      imageWidth: undefined,
      imageHeight: undefined,
    });
  });
});
