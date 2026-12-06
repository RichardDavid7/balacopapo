import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DLNA_URI_PREFIX,
  DlnaRegistry,
  browseDlna,
  browseDlnaMetadata,
  decodeXmlEntities,
  fetchDlnaServerDescription,
  formatDlnaUri,
  isPrivateLanHttpUrl,
  parseDeviceDescriptionXml,
  parseDidlLite,
  parseDlnaDuration,
  parseDlnaUri,
  parseSsdpLocations,
  searchDlna,
  type DlnaServer,
} from './dlna.js';

const LAN_ORIGIN = 'http://192.168.1.50:8200';
const LAN_LOCATION = `${LAN_ORIGIN}/rootDesc.xml`;
const LAN_CONTROL = `${LAN_ORIGIN}/ctl/ContentDir`;

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeDeviceXml(opts?: {
  friendlyName?: string;
  manufacturer?: string;
  udn?: string;
  urlBase?: string;
  controlUrl?: string;
  serviceType?: string;
}): string {
  const friendlyName = opts?.friendlyName ?? 'TrueNAS MiniDLNA';
  const manufacturer = opts?.manufacturer ?? 'ReadyMedia';
  const udn = opts?.udn === undefined ? 'uuid:4d696e69-444c-164e-9d41-aabbccddeeff' : opts.udn;
  const urlBase = opts?.urlBase ? `<URLBase>${opts.urlBase}</URLBase>` : '';
  const controlUrl = opts?.controlUrl ?? '/ctl/ContentDir';
  const serviceType = opts?.serviceType ?? 'urn:schemas-upnp-org:service:ContentDirectory:1';

  return `<?xml version="1.0" encoding="utf-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  ${urlBase}
  <device>
    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>
    <friendlyName>${friendlyName}</friendlyName>
    <manufacturer>${manufacturer}</manufacturer>
    ${udn ? `<UDN>${udn}</UDN>` : ''}
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType>
        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>
        <controlURL>/ctl/ConnectionMgr</controlURL>
      </service>
      <service>
        <serviceType>${serviceType}</serviceType>
        <serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId>
        <controlURL>${controlUrl}</controlURL>
      </service>
    </serviceList>
  </device>
</root>`;
}

function makeSoapResponse(action: 'Browse' | 'Search', didlXml: string, returned: number, total: number): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <u:${action}Response xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1">
      <Result>${escapeXml(didlXml)}</Result>
      <NumberReturned>${returned}</NumberReturned>
      <TotalMatches>${total}</TotalMatches>
      <UpdateID>1</UpdateID>
    </u:${action}Response>
  </s:Body>
</s:Envelope>`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isPrivateLanHttpUrl (SSRF guard)', () => {
  it('allows private RFC1918 IPv4, CGNAT/Tailscale, and safe .local mDNS hostnames', () => {
    const allowed = [
      'http://10.0.0.1:8200/rootDesc.xml',
      'https://10.255.255.254/stream/1.flac',
      'http://172.16.0.1:32469/DeviceDescription.xml',
      'http://172.24.12.9:8096/dlna',
      'https://172.31.255.254/audio.mp3',
      'http://192.168.0.1:8200/rootDesc.xml',
      'https://192.168.1.50:443/MediaItems/42.flac',
      'http://100.64.0.1:8200/rootDesc.xml',
      'http://100.100.100.100:8200/MediaItems/1.flac',
      'https://100.127.255.254:8096/dlna/desc.xml',
      'http://nas.local:8200/rootDesc.xml',
      'https://truenas-01.local/audio.flac',
      'http://media.home.local:32469/desc.xml',
    ];
    for (const url of allowed) {
      expect(isPrivateLanHttpUrl(url), url).toBe(true);
    }
  });

  it('rejects loopback, link-local / cloud metadata, public IPs, embedded creds, bad schemes, and leading dash', () => {
    const blocked = [
      '',
      '   ',
      '-http://192.168.1.50:8200/rootDesc.xml',
      ' -http://192.168.1.50:8200/rootDesc.xml',
      'http://192.168.1.50:8200/a\nb',
      'http://127.0.0.1:8200/rootDesc.xml',
      'http://127.1.2.3/audio.mp3',
      'http://0177.0.0.1/audio.mp3',
      'http://2130706433/audio.mp3',
      'http://localhost:8200/rootDesc.xml',
      'http://LOCALHOST/audio.mp3',
      'http://localhost.local:8200/rootDesc.xml',
      'http://sub.localhost.local/audio.mp3',
      'http://127.0.0.1.local/audio.mp3',
      'http://[::1]:8200/rootDesc.xml',
      'http://[::ffff:127.0.0.1]:8200/rootDesc.xml',
      'http://0.0.0.0:8200/rootDesc.xml',
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.0.1/audio.mp3',
      'http://[fe80::1]:8200/rootDesc.xml',
      'http://8.8.8.8/audio.mp3',
      'https://1.1.1.1/audio.mp3',
      'https://example.com/audio.mp3',
      'http://172.15.255.255/audio.mp3',
      'http://172.32.0.1/audio.mp3',
      'http://100.63.255.255/audio.mp3',
      'http://100.128.0.1/audio.mp3',
      'http://192.167.1.1/audio.mp3',
      'http://192.169.1.1/audio.mp3',
      'http://user:pass@192.168.1.50:8200/audio.mp3',
      'http://user@192.168.1.50:8200/audio.mp3',
      'http://:pass@192.168.1.50:8200/audio.mp3',
      'http://@192.168.1.50:8200/audio.mp3',
      'ftp://192.168.1.50/audio.mp3',
      'file:///etc/passwd',
      'dlna://abc123/0',
      'http://.local/audio.mp3',
      'http://-bad.local/audio.mp3',
    ];
    for (const url of blocked) {
      expect(isPrivateLanHttpUrl(url), url).toBe(false);
    }
  });
});

describe('formatDlnaUri and parseDlnaUri', () => {
  it('formats and roundtrips DLNA URIs with special characters', () => {
    expect(DLNA_URI_PREFIX).toBe('dlna://');

    const uri = formatDlnaUri('a1b2c3d4e5f6', '1$4$12/Rock & Roll.flac');
    expect(uri).toBe('dlna://a1b2c3d4e5f6/1%244%2412%2FRock%20%26%20Roll.flac');
    expect(parseDlnaUri(uri)).toEqual({
      serverId: 'a1b2c3d4e5f6',
      objectId: '1$4$12/Rock & Roll.flac',
    });
    expect(parseDlnaUri('DLNA://srv1/track42')).toEqual({
      serverId: 'srv1',
      objectId: 'track42',
    });
  });

  it('rejects malformed, empty, or control-character DLNA URIs', () => {
    expect(() => formatDlnaUri('', '1')).toThrow();
    expect(() => formatDlnaUri('srv', '   ')).toThrow();
    expect(() => formatDlnaUri('srv\n', '1')).toThrow();
    expect(() => formatDlnaUri('srv', 'obj\0id')).toThrow();

    expect(parseDlnaUri('')).toBeNull();
    expect(parseDlnaUri('http://192.168.1.50/a.mp3')).toBeNull();
    expect(parseDlnaUri('dlna://')).toBeNull();
    expect(parseDlnaUri('dlna://onlyserver')).toBeNull();
    expect(parseDlnaUri('dlna://srv/')).toBeNull();
    expect(parseDlnaUri('dlna:///obj')).toBeNull();
    expect(parseDlnaUri('dlna://srv/a/b')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj?foo=1')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj#frag')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj%00evil')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj%0aevil')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj%0a')).toBeNull();
    expect(parseDlnaUri('dlna://srv/obj\n')).toBeNull();
    expect(parseDlnaUri('dlna://%20/obj')).toBeNull();
    expect(parseDlnaUri('dlna://srv/%E0%A4%A')).toBeNull();
  });
});

describe('parseSsdpLocations', () => {
  it('extracts case-insensitive LOCATION headers, filters unsafe URLs, and deduplicates', () => {
    const messages = [
      [
        'HTTP/1.1 200 OK',
        'CACHE-CONTROL: max-age=1800',
        `LOCATION: ${LAN_LOCATION}`,
        'ST: urn:schemas-upnp-org:device:MediaServer:1',
        '',
      ].join('\r\n'),
      [
        'HTTP/1.1 200 OK',
        `location:   ${LAN_LOCATION}  `,
        'ST: urn:schemas-upnp-org:service:ContentDirectory:1',
      ].join('\n'),
      [
        'HTTP/1.1 200 OK',
        'Location: http://100.90.10.5:32469/DeviceDescription.xml',
      ].join('\r\n'),
      [
        'HTTP/1.1 200 OK',
        'LOCATION: http://127.0.0.1:8200/rootDesc.xml',
      ].join('\r\n'),
      [
        'HTTP/1.1 200 OK',
        'LOCATION: http://169.254.169.254/latest/meta-data/',
      ].join('\r\n'),
      [
        'HTTP/1.1 200 OK',
        'LOCATION: https://evil.example.com/rootDesc.xml',
      ].join('\r\n'),
      [
        'HTTP/1.1 200 OK',
        'Location: http://nas.local:8200/desc.xml',
      ].join('\r\n'),
    ];

    expect(parseSsdpLocations(messages)).toEqual([
      LAN_LOCATION,
      'http://100.90.10.5:32469/DeviceDescription.xml',
      'http://nas.local:8200/desc.xml',
    ]);
  });
});

describe('parseDeviceDescriptionXml and fetchDlnaServerDescription', () => {
  it('parses friendlyName, manufacturer, deterministic 12-hex UDN hash, and ContentDirectory controlURL', () => {
    const udn = 'uuid:4d696e69-444c-164e-9d41-aabbccddeeff';
    const expectedId = crypto.createHash('sha1').update(udn, 'utf8').digest('hex').slice(0, 12);
    const xml = makeDeviceXml({
      friendlyName: 'Casa &amp; Estúdio',
      manufacturer: 'ReadyMedia &lt;DLNA&gt;',
      udn,
      controlUrl: '/ctl/ContentDir',
    });

    const server = parseDeviceDescriptionXml(xml, LAN_LOCATION);
    expect(server).toEqual({
      id: expectedId,
      name: 'Casa & Estúdio',
      manufacturer: 'ReadyMedia <DLNA>',
      locationUrl: LAN_LOCATION,
      controlUrl: LAN_CONTROL,
      origin: LAN_ORIGIN,
    });
    expect(server?.id).toMatch(/^[0-9a-f]{12}$/);
  });

  it('resolves relative controlURL against URLBase and derives deterministic ID without UDN', () => {
    const xml = makeDeviceXml({
      udn: '',
      urlBase: 'http://192.168.1.50:8201/upnp/',
      controlUrl: 'ctl/ContentDir',
    });

    const server = parseDeviceDescriptionXml(xml, LAN_LOCATION);
    expect(server).not.toBeNull();
    expect(server?.controlUrl).toBe('http://192.168.1.50:8201/upnp/ctl/ContentDir');
    expect(server?.origin).toBe('http://192.168.1.50:8201');
    const expectedId = crypto
      .createHash('sha1')
      .update('http://192.168.1.50:8201|http://192.168.1.50:8201/upnp/ctl/ContentDir', 'utf8')
      .digest('hex')
      .slice(0, 12);
    expect(server?.id).toBe(expectedId);
  });

  it('extracts metadata from embedded MediaServer device inside multi-device XML', () => {
    const xml = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <friendlyName>Router Gateway</friendlyName>
    <manufacturer>RouterCorp</manufacturer>
    <UDN>uuid:router-root</UDN>
    <deviceList>
      <device>
        <friendlyName>USB Audio Server</friendlyName>
        <manufacturer>MediaCorp</manufacturer>
        <UDN>uuid:usb-media-server</UDN>
        <serviceList>
          <service>
            <serviceType>urn:schemas-upnp-org:service:ContentDirectory:2</serviceType>
            <controlURL>/media/control</controlURL>
          </service>
        </serviceList>
      </device>
    </deviceList>
  </device>
</root>`;

    const server = parseDeviceDescriptionXml(xml, LAN_LOCATION);
    expect(server?.name).toBe('USB Audio Server');
    expect(server?.manufacturer).toBe('MediaCorp');
    expect(server?.controlUrl).toBe(`${LAN_ORIGIN}/media/control`);
    expect(server?.id).toBe(
      crypto.createHash('sha1').update('uuid:usb-media-server', 'utf8').digest('hex').slice(0, 12),
    );
  });

  it('rejects non-MediaServer XML and SSRF controlURL/URLBase redirections', () => {
    const noContentDir = makeDeviceXml({ serviceType: 'urn:schemas-upnp-org:service:AVTransport:1' });
    expect(parseDeviceDescriptionXml(noContentDir, LAN_LOCATION)).toBeNull();

    const metadataControl = makeDeviceXml({ controlUrl: 'http://169.254.169.254/latest/meta-data/' });
    expect(parseDeviceDescriptionXml(metadataControl, LAN_LOCATION)).toBeNull();

    const loopbackUrlBase = makeDeviceXml({ urlBase: 'http://127.0.0.1:8080/', controlUrl: '/ctl' });
    expect(parseDeviceDescriptionXml(loopbackUrlBase, LAN_LOCATION)).toBeNull();

    expect(parseDeviceDescriptionXml(makeDeviceXml(), 'http://127.0.0.1:8200/rootDesc.xml')).toBeNull();
  });

  it('strips split and nested XML comments completely before parsing device metadata', () => {
    const xml = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <!<!--inner-->--<friendlyName>Fake Commented Name</friendlyName>-->
    <friendlyName>Real LAN Server</friendlyName>
    <manufacturer>HomeNAS</manufacturer>
    <UDN>uuid:clean-xml-1</UDN>
    <serviceList>
      <service>
        <serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType>
        <controlURL>/ctl/ContentDir</controlURL>
      </service>
    </serviceList>
  </device>
</root>`;

    const server = parseDeviceDescriptionXml(xml, LAN_LOCATION);
    expect(server?.name).toBe('Real LAN Server');
    expect(server?.manufacturer).toBe('HomeNAS');
  });

  it('fetchDlnaServerDescription enforces LAN SSRF guard, marks manual servers, and rejects non-MediaServers', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === LAN_LOCATION) {
        return new Response(makeDeviceXml(), { status: 200 });
      }
      if (url === `${LAN_ORIGIN}/not-media.xml`) {
        return new Response('<root><device><friendlyName>TV</friendlyName></device></root>', { status: 200 });
      }
      if (url === `${LAN_ORIGIN}/redir`) {
        return new Response('', { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data/' } });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchDlnaServerDescription('http://169.254.169.254/desc.xml')).rejects.toThrow(/bloqueada/i);
    expect(fetchMock).not.toHaveBeenCalled();

    const manualServer = await fetchDlnaServerDescription(LAN_LOCATION, true);
    expect(manualServer.manual).toBe(true);
    expect(manualServer.name).toBe('TrueNAS MiniDLNA');

    await expect(fetchDlnaServerDescription(`${LAN_ORIGIN}/not-media.xml`)).rejects.toThrow(/ContentDirectory/i);
    await expect(fetchDlnaServerDescription(`${LAN_ORIGIN}/redir`)).rejects.toThrow(/Redirecionamento DLNA bloqueado/i);
  });
});

describe('decodeXmlEntities and parseDlnaDuration', () => {
  it('decodes named, decimal, and hex XML entities in a single pass', () => {
    expect(decodeXmlEntities('Rock &amp; Roll &lt;Live&gt; &quot;2026&quot; &apos;Hi-Res&apos;')).toBe(
      'Rock & Roll <Live> "2026" \'Hi-Res\'',
    );
    expect(decodeXmlEntities('Caf&#233; &#x1F3B5; &#X41;')).toBe('Café 🎵 A');
    // Must not double-decode
    expect(decodeXmlEntities('&amp;lt;tag&amp;gt;')).toBe('&lt;tag&gt;');
    // Invalid code point stays untouched
    expect(decodeXmlEntities('&#999999999;')).toBe('&#999999999;');
  });

  it('parses H:MM:SS, HH:MM:SS.mmm, and MM:SS into rounded seconds', () => {
    expect(parseDlnaDuration('0:03:45')).toBe(225);
    expect(parseDlnaDuration('00:03:45.600')).toBe(226);
    expect(parseDlnaDuration('00:03:45.400')).toBe(225);
    expect(parseDlnaDuration('1:02:03')).toBe(3723);
    expect(parseDlnaDuration('12:34:56.789')).toBe(45297);
    expect(parseDlnaDuration('03:45')).toBe(225);
    expect(parseDlnaDuration('3:45.5')).toBe(226);
    expect(parseDlnaDuration('0:00:00')).toBe(0);

    expect(parseDlnaDuration(null)).toBeNull();
    expect(parseDlnaDuration(undefined)).toBeNull();
    expect(parseDlnaDuration('')).toBeNull();
    expect(parseDlnaDuration('invalid')).toBeNull();
    expect(parseDlnaDuration('1:60:00')).toBeNull();
    expect(parseDlnaDuration('0:00:65')).toBeNull();
  });
});

describe('parseDidlLite', () => {
  const serverRef = { id: 'srv012345678', origin: LAN_ORIGIN };

  it('parses nested containers, audio tracks, entity unescaping, lossless preference, and safe art resolution', () => {
    const didl = `<?xml version="1.0" encoding="utf-8"?>
<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
  <container id="1" parentID="0" childCount="2">
    <dc:title>M&#250;sicas &amp; Playlists</dc:title>
    <upnp:class>object.container.storageFolder</upnp:class>
    <container id="1$2" parentID="1" childCount="1">
      <dc:title><![CDATA[Rock & Roll <FLAC>]]></dc:title>
      <item id="1$2$10" parentID="1$2">
        <dc:title>Neon &amp; Chrome &apos;84</dc:title>
        <upnp:artist role="AlbumArtist">Various Artists</upnp:artist>
        <upnp:artist>Synth &amp; Wave</upnp:artist>
        <upnp:album>Night Drive &quot;Deluxe&quot;</upnp:album>
        <upnp:class>object.item.audioItem.musicTrack</upnp:class>
        <upnp:albumArtURI>/AlbumArt/10.jpg</upnp:albumArtURI>
        <res protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_TN">${LAN_ORIGIN}/thumb/10.jpg</res>
        <res duration="0:04:12.600" bitrate="320000" protocolInfo="http-get:*:audio/mpeg:DLNA.ORG_OP=01;DLNA.ORG_CI=1">${LAN_ORIGIN}/transcode/10.mp3</res>
        <res duration="0:04:12.600" bitrate="1411200" protocolInfo="http-get:*:audio/flac:DLNA.ORG_OP=01;DLNA.ORG_CI=0">${LAN_ORIGIN}/MediaItems/10.flac?fmt=raw&amp;q=1</res>
      </item>
    </container>
  </container>
  <container id="empty" parentID="0" childCount="0"/>
  <item id="video-1" parentID="0">
    <dc:title>Home Movie</dc:title>
    <upnp:class>object.item.videoItem.movie</upnp:class>
    <res duration="1:30:00" protocolInfo="http-get:*:video/mp4:*">${LAN_ORIGIN}/video/1.mp4</res>
  </item>
  <item id="ssrf-track" parentID="0">
    <dc:title>Evil Track</dc:title>
    <upnp:class>object.item.audioItem.musicTrack</upnp:class>
    <res duration="0:02:00" protocolInfo="http-get:*:audio/mpeg:*">http://169.254.169.254/latest/meta-data/</res>
  </item>
  <item id="proto-only-audio" parentID="0">
    <dc:title>Fallback Audio</dc:title>
    <dc:creator>Indie Creator</dc:creator>
    <upnp:class>object.item</upnp:class>
    <upnp:albumArtURI>http://169.254.169.254/evil.jpg</upnp:albumArtURI>
    <res duration="03:20" protocolInfo="http-get:*:audio/ogg:*">/streams/fallback.ogg</res>
  </item>
</DIDL-Lite>`;

    const result = parseDidlLite(didl, serverRef);

    expect(result.containers).toEqual([
      { id: '1', parentId: '0', title: 'Músicas & Playlists', childCount: 2 },
      { id: '1$2', parentId: '1', title: 'Rock & Roll <FLAC>', childCount: 1 },
      { id: 'empty', parentId: '0', title: 'empty', childCount: 0 },
    ]);

    expect(result.tracks).toEqual([
      {
        id: '1$2$10',
        parentId: '1$2',
        title: "Neon & Chrome '84",
        artist: 'Synth & Wave',
        album: 'Night Drive "Deluxe"',
        durationSec: 253,
        thumbnailUrl: `${LAN_ORIGIN}/AlbumArt/10.jpg`,
        streamUrl: `${LAN_ORIGIN}/MediaItems/10.flac?fmt=raw&q=1`,
        uri: formatDlnaUri(serverRef.id, '1$2$10'),
      },
      {
        id: 'proto-only-audio',
        parentId: '0',
        title: 'Fallback Audio',
        artist: 'Indie Creator',
        album: null,
        durationSec: 200,
        thumbnailUrl: null,
        streamUrl: `${LAN_ORIGIN}/streams/fallback.ogg`,
        uri: formatDlnaUri(serverRef.id, 'proto-only-audio'),
      },
    ]);
  });
});

describe('SOAP Browse, Search fallback, and DlnaRegistry', () => {
  const sampleServer: DlnaServer = {
    id: 'abc123def456',
    name: 'TrueNAS MiniDLNA',
    manufacturer: 'ReadyMedia',
    locationUrl: LAN_LOCATION,
    controlUrl: LAN_CONTROL,
    origin: LAN_ORIGIN,
  };

  it('browseDlna sends SOAP BrowseDirectChildren and parses escaped DIDL-Lite', async () => {
    const didl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
      <container id="music" parentID="0" childCount="10"><dc:title>Music</dc:title></container>
      <item id="t1" parentID="0">
        <dc:title>Intro</dc:title>
        <upnp:artist>Band</upnp:artist>
        <upnp:class>object.item.audioItem.musicTrack</upnp:class>
        <res duration="0:01:30" protocolInfo="http-get:*:audio/flac:*">${LAN_ORIGIN}/t1.flac</res>
      </item>
    </DIDL-Lite>`;

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe(LAN_CONTROL);
      expect(init?.method).toBe('POST');
      const headers = init?.headers as Record<string, string>;
      expect(headers.SOAPACTION).toBe('"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"');
      expect(String(init?.body)).toContain('<BrowseFlag>BrowseDirectChildren</BrowseFlag>');
      expect(String(init?.body)).toContain('<ObjectID>0</ObjectID>');
      return new Response(makeSoapResponse('Browse', didl, 2, 12), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await browseDlna(sampleServer, '0', 0, 50);
    expect(res.serverId).toBe(sampleServer.id);
    expect(res.objectId).toBe('0');
    expect(res.totalMatches).toBe(12);
    expect(res.containers).toHaveLength(1);
    expect(res.tracks).toHaveLength(1);
    expect(res.tracks[0]?.streamUrl).toBe(`${LAN_ORIGIN}/t1.flac`);
  });

  it('searchDlna falls back to bounded BFS browseDlna when SOAP Search is unsupported', async () => {
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const soapAction = headers.SOAPACTION;
      const body = String(init?.body ?? '');

      if (soapAction?.includes('#Search')) {
        return new Response(
          '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultstring>UPnPError</faultstring><detail><errorDescription>Unsupported Search</errorDescription></detail></s:Fault></s:Body></s:Envelope>',
          { status: 500 },
        );
      }

      if (body.includes('<ObjectID>0</ObjectID>')) {
        const rootDidl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/">
          <container id="videos" parentID="0" childCount="1"><dc:title>Video</dc:title></container>
          <container id="music" parentID="0" childCount="2"><dc:title>Music</dc:title></container>
        </DIDL-Lite>`;
        return new Response(makeSoapResponse('Browse', rootDidl, 2, 2), { status: 200 });
      }

      if (body.includes('<ObjectID>music</ObjectID>')) {
        const musicDidl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
          <item id="track-99" parentID="music">
            <dc:title>Starlight</dc:title>
            <upnp:artist>Daft Duo</upnp:artist>
            <upnp:album>Cosmic</upnp:album>
            <upnp:class>object.item.audioItem.musicTrack</upnp:class>
            <res duration="0:03:50" protocolInfo="http-get:*:audio/flac:*">${LAN_ORIGIN}/99.flac</res>
          </item>
          <item id="track-100" parentID="music">
            <dc:title>Other Song</dc:title>
            <upnp:artist>Someone</upnp:artist>
            <upnp:class>object.item.audioItem.musicTrack</upnp:class>
            <res duration="0:02:10" protocolInfo="http-get:*:audio/mpeg:*">${LAN_ORIGIN}/100.mp3</res>
          </item>
        </DIDL-Lite>`;
        return new Response(makeSoapResponse('Browse', musicDidl, 2, 2), { status: 200 });
      }

      return new Response(makeSoapResponse('Browse', '<DIDL-Lite/>', 0, 0), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const tracks = await searchDlna(sampleServer, 'daft', 10);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.id).toBe('track-99');
    expect(tracks[0]?.artist).toBe('Daft Duo');
  });

  it('searchDlna uses native SOAP Search when available and bounds BFS fallback to at most 8 containers', async () => {
    const nativeDidl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
      <item id="hit-1" parentID="music">
        <dc:title>Direct Hit</dc:title>
        <upnp:artist>Native Search</upnp:artist>
        <upnp:class>object.item.audioItem.musicTrack</upnp:class>
        <res duration="0:03:00" protocolInfo="http-get:*:audio/flac:*">${LAN_ORIGIN}/hit1.flac</res>
      </item>
    </DIDL-Lite>`;

    const nativeFetch = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers.SOAPACTION).toBe('"urn:schemas-upnp-org:service:ContentDirectory:1#Search"');
      return new Response(makeSoapResponse('Search', nativeDidl, 1, 1), { status: 200 });
    });
    vi.stubGlobal('fetch', nativeFetch);

    const nativeHits = await searchDlna(sampleServer, 'direct', 10);
    expect(nativeHits).toHaveLength(1);
    expect(nativeHits[0]?.id).toBe('hit-1');
    expect(nativeFetch).toHaveBeenCalledTimes(1);

    // Bounded BFS test: root exposes 15 containers, BFS must visit at most 8 containers total (root + 7 children)
    let browseCalls = 0;
    const boundedFetch = vi.fn(async (_input: string | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (headers.SOAPACTION?.includes('#Search')) {
        return new Response('Search unsupported', { status: 500 });
      }
      browseCalls++;
      const body = String(init?.body ?? '');
      if (body.includes('<ObjectID>0</ObjectID>')) {
        const containersXml = Array.from({ length: 15 }, (_, i) =>
          `<container id="c${i}" parentID="0" childCount="1"><dc:title>Folder ${i}</dc:title></container>`,
        ).join('');
        return new Response(
          makeSoapResponse('Browse', `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/">${containersXml}</DIDL-Lite>`, 15, 15),
          { status: 200 },
        );
      }
      return new Response(makeSoapResponse('Browse', '<DIDL-Lite/>', 0, 0), { status: 200 });
    });
    vi.stubGlobal('fetch', boundedFetch);

    const emptyHits = await searchDlna(sampleServer, 'nothing-matches', 10);
    expect(emptyHits).toEqual([]);
    expect(browseCalls).toBeLessThanOrEqual(8);
  });

  it('DlnaRegistry registers manual servers, tracks allowedOrigins, and resolves dlna:// URIs via BrowseMetadata', async () => {
    const metadataDidl = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">
      <item id="1$4$42" parentID="1$4">
        <dc:title>Midnight City</dc:title>
        <upnp:artist>M83</upnp:artist>
        <upnp:album>Hurry Up</upnp:album>
        <upnp:class>object.item.audioItem.musicTrack</upnp:class>
        <upnp:albumArtURI>/art/42.jpg</upnp:albumArtURI>
        <res duration="0:04:03.200" protocolInfo="http-get:*:audio/flac:DLNA.ORG_CI=0">${LAN_ORIGIN}/MediaItems/42.flac</res>
      </item>
    </DIDL-Lite>`;

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === LAN_LOCATION) {
        return new Response(makeDeviceXml(), { status: 200 });
      }
      if (url === LAN_CONTROL) {
        const body = String(init?.body ?? '');
        expect(body).toContain('<BrowseFlag>BrowseMetadata</BrowseFlag>');
        if (body.includes('<ObjectID>1$4$42</ObjectID>')) {
          return new Response(makeSoapResponse('Browse', metadataDidl, 1, 1), { status: 200 });
        }
        return new Response(makeSoapResponse('Browse', '<DIDL-Lite/>', 0, 0), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const registry = new DlnaRegistry();
    const added = await registry.addManual(LAN_LOCATION);

    expect(added.manual).toBe(true);
    expect(registry.get(added.id)).toEqual(added);
    expect(registry.list()).toEqual([added]);
    expect(registry.allowedOrigins()).toEqual(new Set([LAN_ORIGIN]));

    const uri = formatDlnaUri(added.id, '1$4$42');
    const resolved = await registry.resolveUri(uri);
    expect(resolved).toEqual({
      id: '1$4$42',
      parentId: '1$4',
      title: 'Midnight City',
      artist: 'M83',
      album: 'Hurry Up',
      durationSec: 243,
      thumbnailUrl: `${LAN_ORIGIN}/art/42.jpg`,
      streamUrl: `${LAN_ORIGIN}/MediaItems/42.flac`,
      uri,
    });

    // Also validate direct browseDlnaMetadata null case and registry errors
    expect(await browseDlnaMetadata(added, 'missing-id')).toBeNull();
    await expect(registry.resolveUri(formatDlnaUri(added.id, 'missing-id'))).rejects.toThrow(/não encontrada/i);
    await expect(registry.resolveUri('dlna://unknownsrv/42')).rejects.toThrow(/Servidor DLNA não encontrado/i);
    await expect(registry.resolveUri('https://example.com/a.mp3')).rejects.toThrow(/URI dlna:\/\/ inválida/i);
  });
});
