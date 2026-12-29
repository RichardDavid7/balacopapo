import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns';
import os from 'node:os';

const MAX_DLNA_XML_BYTES = 4 * 1024 * 1024; // 4 MB cap against hostile LAN OOM (MED-21)

async function readBoundedResponseText(response: Response, maxBytes = MAX_DLNA_XML_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('Resposta XML DLNA excedeu o limite máximo de tamanho');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Resposta XML DLNA excedeu o limite máximo de tamanho');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

export const DLNA_URI_PREFIX = 'dlna://';

const SSDP_MULTICAST_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
const SSDP_SEARCH_TARGETS = [
  'urn:schemas-upnp-org:device:MediaServer:1',
  'urn:schemas-upnp-org:service:ContentDirectory:1',
] as const;

const CONTENT_DIRECTORY_SERVICE_PREFIX = 'urn:schemas-upnp-org:service:contentdirectory:';
const CONTENT_DIRECTORY_SERVICE_URN = 'urn:schemas-upnp-org:service:ContentDirectory:1';

const DESCRIPTION_TIMEOUT_MS = 8_000;
const SOAP_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const BFS_MAX_CONTAINERS = 8;
const BFS_MAX_ITEMS = 400;

export interface DlnaServer {
  id: string;
  name: string;
  manufacturer: string | null;
  locationUrl: string;
  controlUrl: string;
  origin: string;
  manual?: boolean;
}

export interface DlnaContainer {
  id: string;
  parentId: string;
  title: string;
  childCount: number | null;
}

export interface DlnaTrack {
  id: string;
  parentId: string;
  title: string;
  artist: string | null;
  album: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  streamUrl: string;
  uri: string;
}

export interface DlnaBrowseResult {
  serverId: string;
  objectId: string;
  containers: DlnaContainer[];
  tracks: DlnaTrack[];
  totalMatches: number;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    octets.push(num);
  }
  const a = octets[0];
  const b = octets[1];
  const c = octets[2];
  const d = octets[3];
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
  return [a, b, c, d];
}

function isPrivateOrTailscaleIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
  return false;
}

function isSafeMdnsLocalHost(host: string): boolean {
  if (!host.endsWith('.local')) return false;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.local$/.test(host)) {
    return false;
  }
  const prefix = host.slice(0, -'.local'.length);
  if (
    prefix === 'localhost'
    || prefix.endsWith('.localhost')
    || prefix === 'loopback'
    || prefix === 'ip6-localhost'
    || prefix === 'ip6-loopback'
  ) {
    return false;
  }
  const maybeIpv4 = parseIpv4Octets(prefix);
  if (maybeIpv4) {
    const [a, b] = maybeIpv4;
    if (a === 127 || a === 0 || (a === 169 && b === 254)) return false;
  }
  return true;
}

/**
 * Valida estritamente URLs HTTP(S) apontando para rede privada LAN, Tailscale (100.64.0.0/10)
 * ou hostname mDNS `.local` (não-loopback). Bloqueia loopback, metadados de nuvem, IPv6
 * link-local, credenciais embutidas e endereços públicos da internet.
 */
export function isPrivateLanHttpUrl(raw: string): boolean {
  if (typeof raw !== 'string' || hasControlChars(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed || raw.startsWith('-') || trimmed.startsWith('-')) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  // Rejeita autoridade contendo '@' (ex.: http://@192.168.1.1/)
  const afterScheme = trimmed.slice(parsed.protocol.length + 2);
  const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
  if (authority.includes('@')) {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host === '0.0.0.0' || host === '::1' || host.includes(':')) {
    return false;
  }

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isPrivateOrTailscaleIpv4(ipv4);
  }

  return isSafeMdnsLocalHost(host);
}

export function formatDlnaUri(serverId: string, objectId: string): string {
  if (typeof serverId !== 'string' || hasControlChars(serverId)) {
    throw new Error('ID do servidor DLNA inválido');
  }
  if (typeof objectId !== 'string' || hasControlChars(objectId)) {
    throw new Error('ID do item DLNA inválido');
  }
  const sid = serverId.trim();
  const oid = objectId.trim();
  if (!sid) {
    throw new Error('ID do servidor DLNA inválido');
  }
  if (!oid) {
    throw new Error('ID do item DLNA inválido');
  }
  return `${DLNA_URI_PREFIX}${encodeURIComponent(sid)}/${encodeURIComponent(oid)}`;
}

export function parseDlnaUri(raw: string): { serverId: string; objectId: string } | null {
  if (typeof raw !== 'string' || hasControlChars(raw)) return null;
  const trimmed = raw.trim();
  if (!/^dlna:\/\//i.test(trimmed)) return null;
  const rest = trimmed.slice(DLNA_URI_PREFIX.length);
  if (!rest || /[\s?#\\]/.test(rest)) return null;

  const parts = rest.split('/');
  if (parts.length !== 2) return null;
  const rawServerId = parts[0];
  const rawObjectId = parts[1];
  if (!rawServerId || !rawObjectId) return null;

  try {
    const decodedServerId = decodeURIComponent(rawServerId);
    const decodedObjectId = decodeURIComponent(rawObjectId);
    if (hasControlChars(decodedServerId) || hasControlChars(decodedObjectId)) {
      return null;
    }
    const serverId = decodedServerId.trim();
    const objectId = decodedObjectId.trim();
    if (!serverId || !objectId) {
      return null;
    }
    return { serverId, objectId };
  } catch {
    return null;
  }
}

export function decodeXmlEntities(s: string): string {
  if (!s || !s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/gi, (match, rawEntity: string) => {
    const lower = rawEntity.toLowerCase();
    switch (lower) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'amp':
        return '&';
      default: {
        if (!lower.startsWith('#')) return match;
        const isHex = lower.startsWith('#x');
        const codePoint = Number.parseInt(lower.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
          return match;
        }
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
    }
  });
}

function encodeXmlEntities(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unwrapCdataAndDecode(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('<![CDATA[') && trimmed.endsWith(']]>')) {
    return trimmed.slice('<![CDATA['.length, -']]>'.length).trim();
  }
  return decodeXmlEntities(trimmed).trim();
}

function parseXmlAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrSource)) !== null) {
    const name = match[1]?.toLowerCase();
    const rawVal = match[2] ?? match[3] ?? '';
    if (name) {
      attrs[name] = decodeXmlEntities(rawVal);
    }
  }
  return attrs;
}

function extractTagContent(xml: string, localTagName: string): string | null {
  const re = new RegExp(
    `<(?:[a-zA-Z_][\\w.-]*:)?${localTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z_][\\w.-]*:)?${localTagName}>`,
    'i',
  );
  const match = re.exec(xml);
  if (!match || match[1] === undefined) return null;
  return match[1];
}

function stripXmlComments(xml: string): string {
  let current = xml;
  while (true) {
    const start = current.indexOf('<!--');
    if (start === -1) break;
    const end = current.indexOf('-->', start + 4);
    if (end === -1) {
      current = current.slice(0, start);
      break;
    }
    current = current.slice(0, start) + current.slice(end + 3);
  }
  return current;
}

function findEnclosingDeviceBlock(xml: string, serviceIndex: number): string {
  const tagRe = /<(\/?)(?:[a-zA-Z_][\w.-]*:)?device(?:\s[^>]*)?>/gi;
  const stack: number[] = [];
  let bestStart = -1;
  let bestEnd = -1;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(xml)) !== null) {
    const isClose = match[1] === '/';
    if (!isClose) {
      stack.push(match.index);
    } else {
      const start = stack.pop();
      if (start !== undefined) {
        const end = match.index + match[0].length;
        if (start <= serviceIndex && serviceIndex <= end) {
          if (bestStart === -1 || end - start < bestEnd - bestStart) {
            bestStart = start;
            bestEnd = end;
          }
        }
      }
    }
  }

  if (bestStart !== -1 && bestEnd !== -1) {
    return xml.slice(bestStart, bestEnd);
  }
  return xml;
}

function removeNestedLists(deviceXml: string): string {
  let prev: string;
  let current = deviceXml;
  do {
    prev = current;
    current = current
      .replace(/<(?:[a-zA-Z_][\w.-]*:)?deviceList(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?deviceList>/gi, '')
      .replace(/<(?:[a-zA-Z_][\w.-]*:)?serviceList(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-zA-Z_][\w.-]*:)?serviceList>/gi, '');
  } while (current !== prev);
  return current;
}

export function parseSsdpLocations(messages: string[]): string[] {
  const seen = new Set<string>();
  const locations: string[] = [];

  for (const msg of messages) {
    if (typeof msg !== 'string' || !msg) continue;
    const lines = msg.split(/\r?\n/);
    for (const line of lines) {
      const m = /^location\s*:\s*(.+)$/i.exec(line.trim());
      if (!m || !m[1]) continue;
      const candidate = m[1].trim();
      if (!isPrivateLanHttpUrl(candidate)) continue;
      if (!seen.has(candidate)) {
        seen.add(candidate);
        locations.push(candidate);
      }
    }
  }

  return locations;
}

export function parseDeviceDescriptionXml(xml: string, locationUrl: string): DlnaServer | null {
  const trimmedLocation = locationUrl.trim();
  if (!isPrivateLanHttpUrl(trimmedLocation)) return null;
  if (typeof xml !== 'string' || !xml.trim()) return null;

  const cleanXml = stripXmlComments(xml);

  const serviceRe = /<(?:[a-zA-Z_][\w.-]*:)?service(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?service>/gi;
  let matchedControlPath: string | null = null;
  let matchedServiceIndex = -1;
  let serviceMatch: RegExpExecArray | null;

  while ((serviceMatch = serviceRe.exec(cleanXml)) !== null) {
    const body = serviceMatch[1] ?? '';
    const rawType = extractTagContent(body, 'serviceType');
    if (!rawType) continue;
    const serviceType = unwrapCdataAndDecode(rawType).toLowerCase();
    if (!serviceType.includes(CONTENT_DIRECTORY_SERVICE_PREFIX)) continue;

    const rawControl = extractTagContent(body, 'controlURL');
    if (!rawControl) continue;
    const controlPath = unwrapCdataAndDecode(rawControl);
    if (!controlPath) continue;

    matchedControlPath = controlPath;
    matchedServiceIndex = serviceMatch.index;
    break;
  }

  if (!matchedControlPath) return null;

  const rawUrlBase = extractTagContent(cleanXml, 'URLBase');
  const urlBaseText = rawUrlBase ? unwrapCdataAndDecode(rawUrlBase) : '';
  let baseForResolve = trimmedLocation;
  if (urlBaseText) {
    try {
      const resolvedBase = new URL(urlBaseText, trimmedLocation).toString();
      if (!isPrivateLanHttpUrl(resolvedBase)) return null;
      baseForResolve = resolvedBase;
    } catch {
      return null;
    }
  }

  let controlUrl: string;
  try {
    controlUrl = new URL(matchedControlPath, baseForResolve).toString();
  } catch {
    return null;
  }
  if (!isPrivateLanHttpUrl(controlUrl)) return null;

  const origin = new URL(controlUrl).origin;
  const deviceBlock = findEnclosingDeviceBlock(cleanXml, matchedServiceIndex);
  const deviceHeader = removeNestedLists(deviceBlock);

  const rawFriendlyName = extractTagContent(deviceHeader, 'friendlyName') ?? extractTagContent(cleanXml, 'friendlyName');
  const rawManufacturer = extractTagContent(deviceHeader, 'manufacturer') ?? extractTagContent(cleanXml, 'manufacturer');
  const rawUdn = extractTagContent(deviceHeader, 'UDN') ?? extractTagContent(cleanXml, 'UDN');

  const friendlyName = rawFriendlyName ? unwrapCdataAndDecode(rawFriendlyName) : '';
  const manufacturer = rawManufacturer ? unwrapCdataAndDecode(rawManufacturer) : '';
  const udn = rawUdn ? unwrapCdataAndDecode(rawUdn) : '';

  const idSeed = udn || `${origin}|${controlUrl}`;
  const id = crypto.createHash('sha1').update(idSeed, 'utf8').digest('hex').slice(0, 12);
  const fallbackName = new URL(trimmedLocation).hostname;

  return {
    id,
    name: friendlyName || fallbackName,
    manufacturer: manufacturer || null,
    locationUrl: trimmedLocation,
    controlUrl,
    origin,
  };
}

async function safeLanFetch(
  initialUrl: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl.trim();
  let currentMethod = init.method ?? 'GET';
  let currentBody = init.body;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isPrivateLanHttpUrl(currentUrl)) {
      throw new Error('URL DLNA bloqueada: apenas endereços privados da rede local (LAN/Tailscale) são permitidos');
    }
    const parsedHost = new URL(currentUrl).hostname.toLowerCase();
    if (parsedHost.endsWith('.local')) {
      try {
        const raw = await dns.promises.lookup(parsedHost, { all: true }) as
          | Array<{ address: string }>
          | { address: string };
        const list = Array.isArray(raw) ? raw : [raw];
        for (const entry of list) {
          const octets = parseIpv4Octets(entry.address);
          if (!octets || !isPrivateOrTailscaleIpv4(octets)) {
            throw new Error('Host mDNS .local resolveu para endereço não-LAN bloqueado');
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('bloqueado')) throw err;
        // DNS failure will naturally fail fetch below or throw if unreachable
      }
    }

    const response = await fetch(currentUrl, {
      ...init,
      method: currentMethod,
      body: currentBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        return { response, finalUrl: currentUrl };
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new Error('Redirecionamento DLNA inválido');
      }
      if (!isPrivateLanHttpUrl(nextUrl)) {
        throw new Error('Redirecionamento DLNA bloqueado: destino fora da rede local');
      }
      currentUrl = nextUrl;
      if (response.status === 301 || response.status === 302 || response.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Limite de redirecionamentos DLNA excedido');
}

export async function fetchDlnaServerDescription(locationUrl: string, manual?: boolean): Promise<DlnaServer> {
  const trimmed = locationUrl.trim();
  if (!isPrivateLanHttpUrl(trimmed)) {
    throw new Error('URL do servidor DLNA bloqueada: informe um endereço HTTP(S) da rede local (LAN/Tailscale)');
  }

  const { response, finalUrl } = await safeLanFetch(
    trimmed,
    {
      method: 'GET',
      headers: { Accept: 'application/xml, text/xml, */*' },
    },
    DESCRIPTION_TIMEOUT_MS,
  );

  if (!response.ok) {
    throw new Error(`Falha ao consultar a descrição do servidor DLNA (HTTP ${response.status})`);
  }

  const xml = await readBoundedResponseText(response);
  const parsed = parseDeviceDescriptionXml(xml, finalUrl);
  if (!parsed) {
    throw new Error(
      'O endereço informado não corresponde a um servidor de mídia DLNA/UPnP compatível (serviço ContentDirectory não encontrado)',
    );
  }

  if (manual) {
    return { ...parsed, manual: true };
  }
  return parsed;
}

function getLocalLanIpv4Addresses(): string[] {
  const addresses: string[] = [];
  const seen = new Set<string>();
  const interfaces = os.networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const octets = parseIpv4Octets(info.address);
      if (!octets || !isPrivateOrTailscaleIpv4(octets)) continue;
      if (!seen.has(info.address)) {
        seen.add(info.address);
        addresses.push(info.address);
      }
    }
  }

  return addresses;
}

function buildSsdpSearchPacket(searchTarget: string, mxSeconds: number): Buffer {
  const payload = [
    'M-SEARCH * HTTP/1.1',
    `HOST: ${SSDP_MULTICAST_ADDR}:${SSDP_PORT}`,
    'MAN: "ssdp:discover"',
    `MX: ${mxSeconds}`,
    `ST: ${searchTarget}`,
    'USER-AGENT: Balacopapo-Utilities/1.3 UPnP/1.1',
    '',
    '',
  ].join('\r\n');
  return Buffer.from(payload, 'utf8');
}

function collectSsdpReplies(timeoutMs: number): Promise<string[]> {
  const clampedMs = Math.max(200, Math.min(15_000, Number.isFinite(timeoutMs) ? Math.floor(timeoutMs) : 2500));
  const mxSeconds = Math.max(1, Math.min(5, Math.floor(clampedMs / 1000)));
  const bindAddresses = getLocalLanIpv4Addresses();
  const targetsToBind = bindAddresses.length > 0 ? bindAddresses : ['0.0.0.0'];

  return new Promise((resolve) => {
    const rawMessages: string[] = [];
    const sockets: dgram.Socket[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let closed = false;

    const cleanupAndResolve = () => {
      if (closed) return;
      closed = true;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      for (const sock of sockets) {
        try {
          sock.close();
        } catch {
          // Socket já fechado
        }
      }
      resolve(rawMessages);
    };

    const sendAllProbes = (sock: dgram.Socket) => {
      if (closed) return;
      for (const st of SSDP_SEARCH_TARGETS) {
        const packet = buildSsdpSearchPacket(st, mxSeconds);
        try {
          sock.send(packet, 0, packet.length, SSDP_PORT, SSDP_MULTICAST_ADDR, () => undefined);
        } catch {
          // Ignora erro de envio em interface indisponível
        }
      }
    };

    for (const addr of targetsToBind) {
      let sock: dgram.Socket;
      try {
        sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      } catch {
        continue;
      }
      sockets.push(sock);

      sock.on('error', () => {
        // Ignora falhas transitórias de socket/interface durante descoberta UDP
      });
      sock.on('message', (msg: Buffer) => {
        rawMessages.push(msg.toString('utf8'));
      });

      try {
        sock.bind(0, addr, () => {
          if (closed) return;
          try {
            sock.setMulticastTTL(2);
          } catch {
            // Opcional em algumas interfaces
          }
          if (addr !== '0.0.0.0') {
            try {
              sock.setMulticastInterface(addr);
            } catch {
              // Interfaces virtuais/TUN podem rejeitar setMulticastInterface
            }
          }
          sendAllProbes(sock);
          if (clampedMs >= 800) {
            const retryTimer = setTimeout(() => sendAllProbes(sock), 250);
            timers.push(retryTimer);
          }
        });
      } catch {
        // Falha síncrona de bind nessa interface — tenta as demais
      }
    }

    const doneTimer = setTimeout(cleanupAndResolve, clampedMs);
    timers.push(doneTimer);
  });
}

export async function discoverDlnaServers(timeoutMs = 2500): Promise<DlnaServer[]> {
  const replies = await collectSsdpReplies(timeoutMs);
  const locations = parseSsdpLocations(replies);
  if (locations.length === 0) return [];

  const settled = await Promise.allSettled(locations.map((loc) => fetchDlnaServerDescription(loc, false)));
  const byId = new Map<string, DlnaServer>();

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      const server = outcome.value;
      if (!byId.has(server.id)) {
        byId.set(server.id, server);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function parseDlnaDuration(raw: string | undefined | null): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hms = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(trimmed);
  if (hms && hms[1] !== undefined && hms[2] !== undefined && hms[3] !== undefined) {
    const hours = Number.parseInt(hms[1], 10);
    const minutes = Number.parseInt(hms[2], 10);
    const seconds = Number.parseFloat(hms[3]);
    if (
      !Number.isFinite(hours)
      || !Number.isFinite(minutes)
      || !Number.isFinite(seconds)
      || minutes >= 60
      || seconds >= 60
    ) {
      return null;
    }
    return Math.round(hours * 3600 + minutes * 60 + seconds);
  }

  const ms = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(trimmed);
  if (ms && ms[1] !== undefined && ms[2] !== undefined) {
    const minutes = Number.parseInt(ms[1], 10);
    const seconds = Number.parseFloat(ms[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) {
      return null;
    }
    return Math.round(minutes * 60 + seconds);
  }

  return null;
}

interface RawDidlResource {
  url: string;
  protocolInfo: string;
  durationSec: number | null;
  bitrate: number | null;
}

interface PendingContainer {
  depth: number;
  id: string;
  parentId: string;
  title: string | null;
  childCount: number | null;
}

interface PendingItem {
  depth: number;
  id: string;
  parentId: string;
  title: string | null;
  artist: string | null;
  albumArtist: string | null;
  creator: string | null;
  album: string | null;
  upnpClass: string;
  albumArtUris: string[];
  resources: RawDidlResource[];
}

function localTagName(rawTag: string): string {
  const colonIdx = rawTag.indexOf(':');
  return (colonIdx >= 0 ? rawTag.slice(colonIdx + 1) : rawTag).toLowerCase();
}

function scoreAudioResource(res: RawDidlResource): number | null {
  const proto = res.protocolInfo.toLowerCase();

  // Ignora recursos claramente não-áudio (capas, vídeos, legendas)
  if (
    proto.includes(':image/')
    || proto.includes(':video/')
    || proto.includes(':text/')
    || proto.includes(':application/x-subrip')
  ) {
    return null;
  }

  let score = 0;

  if (proto.includes(':audio/')) {
    score += 100;
  } else {
    score += 20;
  }

  // Preferência forte para stream direto (não transcodificado: DLNA.ORG_CI=0 ou ausente)
  if (proto.includes('dlna.org_ci=1')) {
    score += 0;
  } else if (proto.includes('dlna.org_ci=0')) {
    score += 50;
  } else {
    score += 40;
  }

  // Preferência para formatos lossless e codecs de alta qualidade
  const lowerUrl = res.url.toLowerCase().split('?', 1)[0] ?? '';
  if (proto.includes(':audio/flac') || proto.includes(':audio/x-flac') || lowerUrl.endsWith('.flac')) {
    score += 60;
  } else if (
    proto.includes(':audio/wav')
    || proto.includes(':audio/x-wav')
    || proto.includes(':audio/l16')
    || proto.includes(':audio/pcm')
    || proto.includes(':audio/aiff')
    || proto.includes(':audio/x-aiff')
    || proto.includes(':audio/alac')
    || proto.includes(':audio/x-alac')
    || lowerUrl.endsWith('.wav')
    || lowerUrl.endsWith('.aiff')
    || lowerUrl.endsWith('.alac')
  ) {
    score += 55;
  } else if (
    proto.includes(':audio/opus')
    || proto.includes(':audio/ogg')
    || proto.includes(':audio/vorbis')
    || proto.includes(':audio/mp4')
    || proto.includes(':audio/aac')
    || proto.includes(':audio/m4a')
    || proto.includes(':audio/x-m4a')
    || lowerUrl.endsWith('.opus')
    || lowerUrl.endsWith('.ogg')
    || lowerUrl.endsWith('.m4a')
    || lowerUrl.endsWith('.aac')
  ) {
    score += 30;
  } else if (proto.includes(':audio/mpeg') || proto.includes(':audio/mp3') || lowerUrl.endsWith('.mp3')) {
    score += 20;
  } else if (proto.includes(':audio/x-ms-wma') || proto.includes(':audio/wma') || lowerUrl.endsWith('.wma')) {
    score += 10;
  }

  if (res.bitrate !== null && res.bitrate > 0) {
    score += Math.min(15, res.bitrate / 100_000);
  }

  return score;
}

function resolveSafeOriginUrl(rawUrl: string, origin: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, origin).toString();
    return isPrivateLanHttpUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function finalizeItem(item: PendingItem, server: Pick<DlnaServer, 'id' | 'origin'>): DlnaTrack | null {
  if (!item.id || hasControlChars(item.id)) return null;

  const isAudioClass = item.upnpClass.includes('audioitem') || item.upnpClass.includes('musictrack');
  const hasAudioProto = item.resources.some((r) => r.protocolInfo.toLowerCase().includes(':audio/'));
  if (!isAudioClass && !hasAudioProto) return null;

  let bestRes: RawDidlResource | null = null;
  let bestScore = -Infinity;

  for (const res of item.resources) {
    const score = scoreAudioResource(res);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestRes = res;
    }
  }

  if (!bestRes) return null;

  const durationSec = bestRes.durationSec
    ?? item.resources.find((r) => r.durationSec !== null && scoreAudioResource(r) !== null)?.durationSec
    ?? null;

  let thumbnailUrl: string | null = null;
  for (const artUri of item.albumArtUris) {
    const safeArt = resolveSafeOriginUrl(artUri, server.origin);
    if (safeArt) {
      thumbnailUrl = safeArt;
      break;
    }
  }
  if (!thumbnailUrl) {
    const imageRes = item.resources.find((r) => r.protocolInfo.toLowerCase().includes(':image/'));
    if (imageRes) {
      thumbnailUrl = imageRes.url;
    }
  }

  let uri: string;
  try {
    uri = formatDlnaUri(server.id, item.id);
  } catch {
    return null;
  }

  return {
    id: item.id,
    parentId: item.parentId,
    title: item.title || item.id,
    artist: item.artist ?? item.creator ?? item.albumArtist ?? null,
    album: item.album ?? null,
    durationSec,
    thumbnailUrl,
    streamUrl: bestRes.url,
    uri,
  };
}

export function parseDidlLite(
  didlXml: string,
  server: Pick<DlnaServer, 'id' | 'origin'>,
): { containers: DlnaContainer[]; tracks: DlnaTrack[] } {
  const containers: DlnaContainer[] = [];
  const tracks: DlnaTrack[] = [];

  if (typeof didlXml !== 'string' || !didlXml.trim()) {
    return { containers, tracks };
  }

  const containerStack: PendingContainer[] = [];
  const itemStack: PendingItem[] = [];
  const containerOutputIndex = new Map<PendingContainer, number>();

  interface ActiveLeaf {
    depth: number;
    localName: string;
    attrs: Record<string, string>;
    textParts: string[];
    ownerContainer: PendingContainer | null;
    ownerItem: PendingItem | null;
  }

  let activeLeaf: ActiveLeaf | null = null;
  let depth = 0;

  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z_][\w:.-]*)((?:\s+(?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)?)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(didlXml)) !== null) {
    const full = match[0];

    if (full.startsWith('<!--') || full.startsWith('<?')) {
      continue;
    }

    if (full.startsWith('<![CDATA[')) {
      if (activeLeaf) {
        activeLeaf.textParts.push(full.slice('<![CDATA['.length, -']]>'.length));
      }
      continue;
    }

    const plainText = match[5];
    if (plainText !== undefined) {
      if (activeLeaf) {
        activeLeaf.textParts.push(decodeXmlEntities(plainText));
      }
      continue;
    }

    const isClose = match[1] === '/';
    const rawTag = match[2] ?? '';
    const attrStr = match[3] ?? '';
    const isSelfClosing = match[4] === '/';
    const local = localTagName(rawTag);

    if (!isClose) {
      const currentDepth = depth;
      if (!isSelfClosing) {
        depth++;
      }

      if (local === 'container') {
        const attrs = parseXmlAttributes(attrStr);
        const id = attrs['id']?.trim() ?? '';
        const parentContainer = containerStack[containerStack.length - 1];
        const parentId = attrs['parentid']?.trim() ?? parentContainer?.id ?? '';
        const rawChildCount = attrs['childcount']?.trim();
        let childCount: number | null = null;
        if (rawChildCount && /^\d+$/.test(rawChildCount)) {
          const parsedCount = Number.parseInt(rawChildCount, 10);
          if (Number.isSafeInteger(parsedCount) && parsedCount >= 0) {
            childCount = parsedCount;
          }
        }

        if (id && !hasControlChars(id)) {
          const pending: PendingContainer = {
            depth: currentDepth,
            id,
            parentId,
            title: null,
            childCount,
          };
          const outIdx = containers.length;
          containers.push({
            id: pending.id,
            parentId: pending.parentId,
            title: pending.id,
            childCount: pending.childCount,
          });
          containerOutputIndex.set(pending, outIdx);
          if (!isSelfClosing) {
            containerStack.push(pending);
          }
        }
        continue;
      }

      if (local === 'item') {
        const attrs = parseXmlAttributes(attrStr);
        const id = attrs['id']?.trim() ?? '';
        const parentContainer = containerStack[containerStack.length - 1];
        const parentId = attrs['parentid']?.trim() ?? parentContainer?.id ?? '';
        if (!isSelfClosing) {
          itemStack.push({
            depth: currentDepth,
            id,
            parentId,
            title: null,
            artist: null,
            albumArtist: null,
            creator: null,
            album: null,
            upnpClass: '',
            albumArtUris: [],
            resources: [],
          });
        }
        continue;
      }

      if (!isSelfClosing && !activeLeaf) {
        const topItem = itemStack[itemStack.length - 1] ?? null;
        const topContainer = containerStack[containerStack.length - 1] ?? null;

        if (topItem && currentDepth === topItem.depth + 1) {
          if (
            local === 'title'
            || local === 'artist'
            || local === 'creator'
            || local === 'album'
            || local === 'class'
            || local === 'albumarturi'
            || local === 'res'
          ) {
            activeLeaf = {
              depth: currentDepth,
              localName: local,
              attrs: parseXmlAttributes(attrStr),
              textParts: [],
              ownerContainer: null,
              ownerItem: topItem,
            };
          }
        } else if (topContainer && currentDepth === topContainer.depth + 1 && local === 'title') {
          activeLeaf = {
            depth: currentDepth,
            localName: local,
            attrs: parseXmlAttributes(attrStr),
            textParts: [],
            ownerContainer: topContainer,
            ownerItem: null,
          };
        }
      }
    } else {
      depth = Math.max(0, depth - 1);

      if (activeLeaf && depth === activeLeaf.depth && local === activeLeaf.localName) {
        const value = activeLeaf.textParts.join('').trim();

        if (activeLeaf.ownerContainer) {
          if (activeLeaf.localName === 'title' && value && !activeLeaf.ownerContainer.title) {
            activeLeaf.ownerContainer.title = value;
            const outIdx = containerOutputIndex.get(activeLeaf.ownerContainer);
            if (outIdx !== undefined) {
              const target = containers[outIdx];
              if (target) {
                target.title = value;
              }
            }
          }
        } else if (activeLeaf.ownerItem) {
          const item = activeLeaf.ownerItem;
          switch (activeLeaf.localName) {
            case 'title':
              if (value && !item.title) item.title = value;
              break;
            case 'artist': {
              if (value) {
                const role = (activeLeaf.attrs['role'] ?? '').toLowerCase();
                if (role === 'albumartist') {
                  if (!item.albumArtist) item.albumArtist = value;
                } else if (!item.artist) {
                  item.artist = value;
                }
              }
              break;
            }
            case 'creator':
              if (value && !item.creator) item.creator = value;
              break;
            case 'album':
              if (value && !item.album) item.album = value;
              break;
            case 'class':
              if (value && !item.upnpClass) item.upnpClass = value.toLowerCase();
              break;
            case 'albumarturi':
              if (value) item.albumArtUris.push(value);
              break;
            case 'res': {
              const safeUrl = resolveSafeOriginUrl(value, server.origin);
              if (safeUrl) {
                const rawBitrate = activeLeaf.attrs['bitrate'];
                const parsedBitrate = rawBitrate ? Number.parseInt(rawBitrate, 10) : Number.NaN;
                item.resources.push({
                  url: safeUrl,
                  protocolInfo: activeLeaf.attrs['protocolinfo'] ?? '',
                  durationSec: parseDlnaDuration(activeLeaf.attrs['duration']),
                  bitrate: Number.isFinite(parsedBitrate) && parsedBitrate > 0 ? parsedBitrate : null,
                });
              }
              break;
            }
          }
        }
        activeLeaf = null;
        continue;
      }

      const topItem = itemStack[itemStack.length - 1];
      if (topItem && local === 'item' && depth === topItem.depth) {
        itemStack.pop();
        const track = finalizeItem(topItem, server);
        if (track) {
          tracks.push(track);
        }
        continue;
      }

      const topContainer = containerStack[containerStack.length - 1];
      if (topContainer && local === 'container' && depth === topContainer.depth) {
        containerStack.pop();
      }
    }
  }

  return { containers, tracks };
}

interface SoapContentDirectoryResult {
  didlXml: string;
  numberReturned: number;
  totalMatches: number;
}

async function soapContentDirectoryRequest(
  server: DlnaServer,
  action: 'Browse' | 'Search',
  innerBodyXml: string,
): Promise<SoapContentDirectoryResult> {
  if (!isPrivateLanHttpUrl(server.controlUrl)) {
    throw new Error('URL de controle do servidor DLNA bloqueada (fora da rede local)');
  }

  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
    '  <s:Body>',
    `    <u:${action} xmlns:u="${CONTENT_DIRECTORY_SERVICE_URN}">`,
    innerBodyXml,
    `    </u:${action}>`,
    '  </s:Body>',
    '</s:Envelope>',
  ].join('\n');

  const { response } = await safeLanFetch(
    server.controlUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPACTION: `"${CONTENT_DIRECTORY_SERVICE_URN}#${action}"`,
      },
      body: envelope,
    },
    SOAP_TIMEOUT_MS,
  );

  const responseXml = await readBoundedResponseText(response);
  if (!response.ok) {
    const errDesc = extractTagContent(responseXml, 'errorDescription')
      ?? extractTagContent(responseXml, 'faultstring');
    const detail = errDesc ? `: ${unwrapCdataAndDecode(errDesc)}` : '';
    throw new Error(`DLNA ${action} falhou (HTTP ${response.status})${detail}`);
  }

  const rawResult = extractTagContent(responseXml, 'Result');
  const didlXml = rawResult !== null ? unwrapCdataAndDecode(rawResult) : '';
  const rawReturned = extractTagContent(responseXml, 'NumberReturned');
  const rawTotal = extractTagContent(responseXml, 'TotalMatches');

  const numberReturned = rawReturned ? Number.parseInt(unwrapCdataAndDecode(rawReturned), 10) : 0;
  const totalMatches = rawTotal ? Number.parseInt(unwrapCdataAndDecode(rawTotal), 10) : 0;

  return {
    didlXml,
    numberReturned: Number.isFinite(numberReturned) && numberReturned >= 0 ? numberReturned : 0,
    totalMatches: Number.isFinite(totalMatches) && totalMatches >= 0 ? totalMatches : 0,
  };
}

export async function browseDlna(
  server: DlnaServer,
  objectId = '0',
  start = 0,
  count = 100,
): Promise<DlnaBrowseResult> {
  const safeObjectId = objectId.trim() || '0';
  const safeStart = Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0);
  const safeCount = Math.max(1, Math.min(500, Number.isFinite(count) ? Math.floor(count) : 100));

  const body = [
    `      <ObjectID>${encodeXmlEntities(safeObjectId)}</ObjectID>`,
    '      <BrowseFlag>BrowseDirectChildren</BrowseFlag>',
    '      <Filter>*</Filter>',
    `      <StartingIndex>${safeStart}</StartingIndex>`,
    `      <RequestedCount>${safeCount}</RequestedCount>`,
    '      <SortCriteria></SortCriteria>',
  ].join('\n');

  const soap = await soapContentDirectoryRequest(server, 'Browse', body);
  const parsed = parseDidlLite(soap.didlXml, server);
  const totalMatches = soap.totalMatches > 0 ? soap.totalMatches : parsed.containers.length + parsed.tracks.length;

  return {
    serverId: server.id,
    objectId: safeObjectId,
    containers: parsed.containers,
    tracks: parsed.tracks,
    totalMatches,
  };
}

export async function browseDlnaMetadata(server: DlnaServer, objectId: string): Promise<DlnaTrack | null> {
  const safeObjectId = objectId.trim();
  if (!safeObjectId) return null;

  const body = [
    `      <ObjectID>${encodeXmlEntities(safeObjectId)}</ObjectID>`,
    '      <BrowseFlag>BrowseMetadata</BrowseFlag>',
    '      <Filter>*</Filter>',
    '      <StartingIndex>0</StartingIndex>',
    '      <RequestedCount>1</RequestedCount>',
    '      <SortCriteria></SortCriteria>',
  ].join('\n');

  const soap = await soapContentDirectoryRequest(server, 'Browse', body);
  const parsed = parseDidlLite(soap.didlXml, server);
  return parsed.tracks[0] ?? null;
}

function trackMatchesQuery(track: DlnaTrack, needle: string): boolean {
  if (track.title.toLowerCase().includes(needle)) return true;
  if (track.artist && track.artist.toLowerCase().includes(needle)) return true;
  if (track.album && track.album.toLowerCase().includes(needle)) return true;
  return false;
}

function containerSearchPriority(title: string): number {
  const lower = title.toLowerCase();
  if (/\b(music|m[uú]sica|audio|[aá]udio|songs|faixas|tracks|albums|[aá]lbuns|artists|artistas)\b/.test(lower)) {
    return 0;
  }
  if (/\b(video|v[ií]deo|movies|filmes|photo|foto|pictures|imagens|images)\b/.test(lower)) {
    return 2;
  }
  return 1;
}

export async function searchDlna(server: DlnaServer, query: string, maxItems = 50): Promise<DlnaTrack[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const limit = Math.max(1, Math.min(200, Number.isFinite(maxItems) ? Math.floor(maxItems) : 50));

  // 1. Tenta SOAP Search nativo do ContentDirectory
  try {
    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const criteria = `(dc:title contains "${escaped}" or upnp:artist contains "${escaped}" or upnp:album contains "${escaped}")`;
    const body = [
      '      <ContainerID>0</ContainerID>',
      `      <SearchCriteria>${encodeXmlEntities(criteria)}</SearchCriteria>`,
      '      <Filter>*</Filter>',
      '      <StartingIndex>0</StartingIndex>',
      `      <RequestedCount>${limit}</RequestedCount>`,
      '      <SortCriteria></SortCriteria>',
    ].join('\n');

    const soap = await soapContentDirectoryRequest(server, 'Search', body);
    const parsed = parseDidlLite(soap.didlXml, server);
    if (parsed.tracks.length > 0) {
      return parsed.tracks.slice(0, limit);
    }
  } catch {
    // Muitos servidores DLNA não implementam Search ou rejeitam critérios compostos — faz fallback via BFS
  }

  // 2. Fallback: BFS limitado (até 8 contêineres / 400 itens) usando BrowseDirectChildren
  const needle = trimmed.toLowerCase();
  const queue: string[] = ['0'];
  const visitedContainers = new Set<string>(['0']);
  const seenTrackIds = new Set<string>();
  const matches: DlnaTrack[] = [];

  let containersVisited = 0;
  let itemsScanned = 0;

  while (
    queue.length > 0
    && containersVisited < BFS_MAX_CONTAINERS
    && itemsScanned < BFS_MAX_ITEMS
    && matches.length < limit
  ) {
    const containerId = queue.shift();
    if (containerId === undefined) break;
    containersVisited++;

    const remainingBudget = BFS_MAX_ITEMS - itemsScanned;
    const pageCount = Math.min(100, remainingBudget);

    let result: DlnaBrowseResult;
    try {
      result = await browseDlna(server, containerId, 0, pageCount);
    } catch {
      continue;
    }

    itemsScanned += result.tracks.length + result.containers.length;

    for (const track of result.tracks) {
      if (seenTrackIds.has(track.id)) continue;
      if (trackMatchesQuery(track, needle)) {
        seenTrackIds.add(track.id);
        matches.push(track);
        if (matches.length >= limit) break;
      }
    }

    if (matches.length >= limit) break;

    const sortedChildren = [...result.containers].sort(
      (a, b) => containerSearchPriority(a.title) - containerSearchPriority(b.title),
    );
    for (const child of sortedChildren) {
      if (!visitedContainers.has(child.id)) {
        visitedContainers.add(child.id);
        queue.push(child.id);
      }
    }
  }

  return matches;
}

export class DlnaRegistry {
  private readonly servers = new Map<string, DlnaServer>();

  async discover(timeoutMs?: number): Promise<DlnaServer[]> {
    const found = await discoverDlnaServers(timeoutMs);
    const manualServers = new Map<string, DlnaServer>();
    for (const [id, srv] of this.servers.entries()) {
      if (srv.manual) {
        manualServers.set(id, srv);
      }
    }

    this.servers.clear();
    for (const [id, srv] of manualServers.entries()) {
      this.servers.set(id, srv);
    }
    for (const srv of found) {
      const existingManual = manualServers.get(srv.id);
      if (existingManual) {
        this.servers.set(srv.id, { ...srv, manual: true });
      } else {
        this.servers.set(srv.id, srv);
      }
    }

    return this.list();
  }

  async addManual(url: string): Promise<DlnaServer> {
    const server = await fetchDlnaServerDescription(url, true);
    this.servers.set(server.id, server);
    return server;
  }

  list(): DlnaServer[] {
    return Array.from(this.servers.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: string): DlnaServer | undefined {
    return this.servers.get(id);
  }

  allowedOrigins(): Set<string> {
    const origins = new Set<string>();
    for (const srv of this.servers.values()) {
      if (isPrivateLanHttpUrl(srv.origin)) {
        origins.add(srv.origin);
      }
    }
    return origins;
  }

  async resolveUri(uri: string): Promise<DlnaTrack> {
    const parsed = parseDlnaUri(uri);
    if (!parsed) {
      throw new Error('URI dlna:// inválida');
    }

    const server = this.servers.get(parsed.serverId);
    if (!server) {
      throw new Error('Servidor DLNA não encontrado (execute a descoberta ou adicione o servidor manualmente)');
    }

    const track = await browseDlnaMetadata(server, parsed.objectId);
    if (!track) {
      throw new Error('Faixa DLNA não encontrada no servidor');
    }
    if (!isPrivateLanHttpUrl(track.streamUrl)) {
      throw new Error('URL de stream DLNA bloqueada: endereço fora da rede local');
    }

    return track;
  }
}
