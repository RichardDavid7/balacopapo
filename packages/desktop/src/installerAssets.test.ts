import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const desktopRoot = path.resolve(__dirname, '..');
const buildDir = path.join(desktopRoot, 'build');

function readBmpHeader(filePath: string) {
  const buf = fs.readFileSync(filePath);
  const pixelOffset = buf.readUInt32LE(10);
  const uniqueColors = new Set<number>();
  for (let i = pixelOffset; i + 2 < buf.length; i += 3) {
    uniqueColors.add((buf[i]! << 16) | (buf[i + 1]! << 8) | buf[i + 2]!);
  }
  return {
    length: buf.length,
    signature: buf.toString('ascii', 0, 2),
    fileSize: buf.readUInt32LE(2),
    pixelOffset,
    dibSize: buf.readUInt32LE(14),
    width: buf.readInt32LE(18),
    height: buf.readInt32LE(22),
    planes: buf.readUInt16LE(26),
    bitCount: buf.readUInt16LE(28),
    compression: buf.readUInt32LE(30),
    uniqueColors: uniqueColors.size,
  };
}

function resolveAppBuilderNsisDir(): string {
  const desktopRequire = createRequire(path.join(desktopRoot, 'package.json'));
  const ebPkg = desktopRequire.resolve('electron-builder/package.json');
  const ablPkg = createRequire(ebPkg).resolve('app-builder-lib/package.json');
  return path.join(path.dirname(ablPkg), 'templates', 'nsis');
}

function stripNsisComment(line: string): string {
  let inDouble = false;
  let inSingle = false;
  let inBacktick = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '$' && i + 1 < line.length) {
      i++;
      continue;
    }
    if (!inSingle && !inBacktick && ch === '"') {
      inDouble = !inDouble;
    } else if (!inDouble && !inBacktick && ch === "'") {
      inSingle = !inSingle;
    } else if (!inDouble && !inSingle && ch === '`') {
      inBacktick = !inBacktick;
    } else if (!inDouble && !inSingle && !inBacktick && (ch === ';' || ch === '#')) {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}

const NSIS_BUILTIN_VARS = new Set([
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9',
  'instdir', 'outdir', 'cmdline', 'language', 'hwndparent', 'pluginsdir',
  'exedir', 'exefile', 'exepath', 'temp', 'desktop', 'smprograms', 'appdata',
  'localappdata', 'programfiles', 'programfiles64', 'sysdir', 'windir',
]);

function extractMacros(source: string): Map<string, string[]> {
  const macros = new Map<string, string[]>();
  const lines = source.split(/\r?\n/);
  let currentName: string | null = null;
  let currentBody: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = stripNsisComment(lines[i] ?? '');
    if (!trimmed) continue;

    const macroStart = trimmed.match(/^!macro\s+([A-Za-z0-9_]+)/i);
    if (macroStart?.[1]) {
      expect(currentName, `Nested !macro on line ${i + 1}: ${trimmed}`).toBeNull();
      currentName = macroStart[1].toLowerCase();
      currentBody = [];
      continue;
    }
    if (/^!macroend\b/i.test(trimmed)) {
      expect(currentName, `Unexpected !macroend on line ${i + 1}`).not.toBeNull();
      macros.set(currentName!, currentBody);
      currentName = null;
      currentBody = [];
      continue;
    }
    if (currentName !== null) {
      currentBody.push(trimmed);
    }
  }

  expect(currentName, 'Unclosed !macro block').toBeNull();
  return macros;
}

function evaluateConditionals(
  lines: string[],
  defines: Set<string>,
  definedMacros: Set<string>,
): string[] {
  const active: string[] = [];
  const stack: Array<{ parentActive: boolean; branchTaken: boolean; isActive: boolean; sawElse: boolean }> = [];

  const isCurrentlyActive = () => (stack.length === 0 ? true : stack[stack.length - 1]!.isActive);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = stripNsisComment(lines[i] ?? '');
    if (!trimmed) continue;

    const ifdefMatch = trimmed.match(/^!ifdef\s+([A-Za-z0-9_]+)/i);
    const ifndefMatch = trimmed.match(/^!ifndef\s+([A-Za-z0-9_]+)/i);
    const ifmacrodefMatch = trimmed.match(/^!ifmacrodef\s+([A-Za-z0-9_]+)/i);
    const ifmacrondefMatch = trimmed.match(/^!ifmacrondef\s+([A-Za-z0-9_]+)/i);
    const ifOtherMatch = trimmed.match(/^!if\b/i);

    if (ifdefMatch?.[1] || ifndefMatch?.[1] || ifmacrodefMatch?.[1] || ifmacrondefMatch?.[1] || ifOtherMatch) {
      const parentActive = isCurrentlyActive();
      let cond = true;
      if (ifdefMatch?.[1]) {
        cond = defines.has(ifdefMatch[1]);
      } else if (ifndefMatch?.[1]) {
        cond = !defines.has(ifndefMatch[1]);
      } else if (ifmacrodefMatch?.[1]) {
        cond = definedMacros.has(ifmacrodefMatch[1].toLowerCase());
      } else if (ifmacrondefMatch?.[1]) {
        cond = !definedMacros.has(ifmacrondefMatch[1].toLowerCase());
      }
      stack.push({
        parentActive,
        branchTaken: cond,
        isActive: parentActive && cond,
        sawElse: false,
      });
      continue;
    }

    if (/^!else\b/i.test(trimmed)) {
      expect(stack.length, `Unexpected !else on line ${i + 1}`).toBeGreaterThan(0);
      const top = stack[stack.length - 1]!;
      expect(top.sawElse, `Duplicate !else on line ${i + 1}`).toBe(false);
      top.sawElse = true;
      top.isActive = top.parentActive && !top.branchTaken;
      continue;
    }

    if (/^!endif\b/i.test(trimmed)) {
      expect(stack.length, `Unexpected !endif on line ${i + 1}`).toBeGreaterThan(0);
      stack.pop();
      continue;
    }

    if (isCurrentlyActive()) {
      active.push(trimmed);
    }
  }

  expect(stack.length, 'Unclosed !ifdef/!ifndef/!if block').toBe(0);
  return active;
}

function collectTemplateVarsAndMacros(nsisDir: string, defines: Set<string>, definedMacros: Set<string>) {
  const templateFiles = [
    'installer.nsi',
    'common.nsh',
    'multiUser.nsh',
    'assistedInstaller.nsh',
    'multiUserUi.nsh',
    'installSection.nsh',
    'include/installer.nsh',
    'include/installUtil.nsh',
  ];

  const declaredVars = new Set<string>();
  const templateMacros = new Set<string>(['mui_page_welcome', 'mui_header_text']);

  for (const rel of templateFiles) {
    // Only count vars from templates actually included under this define set
    if (rel === 'assistedInstaller.nsh' && defines.has('ONE_CLICK')) continue;
    if (rel === 'multiUserUi.nsh' && (defines.has('ONE_CLICK') || defines.has('INSTALL_MODE_PER_ALL_USERS'))) continue;
    if ((rel === 'installSection.nsh' || rel === 'include/installer.nsh' || rel === 'include/installUtil.nsh') && defines.has('BUILD_UNINSTALLER')) {
      continue;
    }

    const content = fs.readFileSync(path.join(nsisDir, rel), 'utf8');
    const activeLines = evaluateConditionals(content.split(/\r?\n/), defines, definedMacros);
    for (const line of activeLines) {
      const m = line.match(/^!macro\s+([A-Za-z0-9_]+)/i);
      if (m?.[1]) templateMacros.add(m[1].toLowerCase());

      const v = line.match(/^Var\s+(?:\/GLOBAL\s+)?([A-Za-z0-9_.]+)/i);
      if (v?.[1]) declaredVars.add(v[1].toLowerCase());
    }
  }

  return { declaredVars, templateMacros };
}

describe('Windows NSIS installer assets', () => {
  it('wires installerSidebar, uninstallerSidebar, and maintenance include in electron-builder.yml', () => {
    const yml = fs.readFileSync(path.join(desktopRoot, 'electron-builder.yml'), 'utf8');
    expect(yml).toContain('installerSidebar: ./build/installerSidebar.bmp');
    expect(yml).toContain('uninstallerSidebar: ./build/uninstallerSidebar.bmp');
    expect(yml).toContain('include: ./build/installer.nsh');
  });

  it.each(['installerSidebar.bmp', 'uninstallerSidebar.bmp'])(
    'ships valid 164x314 24-bit uncompressed non-blank BMP for %s',
    (filename) => {
      const fullPath = path.join(buildDir, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      const header = readBmpHeader(fullPath);
      expect(header.uniqueColors).toBeGreaterThan(100);
      expect({ ...header, uniqueColors: undefined }).toEqual({
        length: 154542,
        signature: 'BM',
        fileSize: 154542,
        pixelOffset: 54,
        dibSize: 40,
        width: 164,
        height: 314,
        planes: 1,
        bitCount: 24,
        compression: 0,
        uniqueColors: undefined,
      });
    },
  );

  it('stores installer.nsh as valid UTF-8 without BOM and defines required maintenance hooks', () => {
    const rawBytes = fs.readFileSync(path.join(buildDir, 'installer.nsh'));
    expect(rawBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    const nsh = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);

    expect(nsh).toContain('!macro customWelcomePage');
    expect(nsh).toContain('Function balaDetectExistingInstall');
    expect(nsh).toContain('Function balaMaintenanceCreate');
    expect(nsh).toContain('Function balaMaintenanceLeave');
    expect(nsh).toContain('!macro customInstallMode');
    expect(nsh).toContain('!macro customInstall');
    expect(nsh).toContain('${Silent}');
    expect(nsh).toContain('${isUpdated}');
    expect(nsh).toContain('${UAC_IsInnerInstance}');
    expect(nsh).toContain('${UNINSTALL_FILENAME}');
    expect(nsh).toContain('${APP_EXECUTABLE_FILENAME}');
    expect(nsh).not.toMatch(/^\s*!endmacro\b/im);
    expect(nsh).not.toMatch(/^\s*!elseif\b/im);
  });

  it.each([
    {
      name: 'Pass 1: BUILD_UNINSTALLER (assisted multi-user)',
      defines: ['BUILD_UNINSTALLER', 'INSTALL_MODE_PER_ALL_USERS_REQUIRED', 'allowToChangeInstallationDirectory', 'MULTIUSER_INSTALLMODE_ALLOW_ELEVATION'],
      expandedMacros: ['custominstallmode'],
      expectEmptyExpansion: true,
    },
    {
      name: 'Pass 2: Main assisted multi-user installer (electron-builder.yml default)',
      defines: ['INSTALL_MODE_PER_ALL_USERS_REQUIRED', 'allowToChangeInstallationDirectory', 'MULTIUSER_INSTALLMODE_ALLOW_ELEVATION'],
      expandedMacros: ['customwelcomepage', 'custominstallmode', 'custominstall'],
      expectEmptyExpansion: false,
    },
    {
      name: 'Pass 2: perMachine: true (INSTALL_MODE_PER_ALL_USERS)',
      defines: ['INSTALL_MODE_PER_ALL_USERS', 'INSTALL_MODE_PER_ALL_USERS_REQUIRED', 'allowToChangeInstallationDirectory'],
      expandedMacros: ['customwelcomepage', 'custominstall'],
      expectEmptyExpansion: false,
    },
    {
      name: 'Pass 2: oneClick: true (ONE_CLICK)',
      defines: ['ONE_CLICK'],
      expandedMacros: ['custominstall'],
      expectEmptyExpansion: true,
    },
  ])(
    'passes NSIS -WX structural, preprocessor, scope, and template-symbol verification for $name',
    ({ defines: defineList, expandedMacros, expectEmptyExpansion }) => {
      const nsh = fs.readFileSync(path.join(buildDir, 'installer.nsh'), 'utf8');
      const macros = extractMacros(nsh);
      const defines = new Set(defineList);
      const definedMacroNames = new Set(macros.keys());

      const nsisDir = resolveAppBuilderNsisDir();
      const { declaredVars: templateVars, templateMacros } = collectTemplateVarsAndMacros(
        nsisDir,
        defines,
        definedMacroNames,
      );

      // Expand only the hooks that app-builder-lib actually expands in this pass
      const expandedLines: string[] = [];
      for (const macroName of expandedMacros) {
        const body = macros.get(macroName);
        if (!body) continue;
        expandedLines.push(...evaluateConditionals(body, defines, definedMacroNames));
      }

      if (expectEmptyExpansion) {
        expect(expandedLines).toEqual([]);
        return;
      }

      expect(expandedLines.length).toBeGreaterThan(0);

      let funcDepth = 0;
      let logicIfDepth = 0;
      const localVars = new Set<string>();
      const localFunctions = new Set<string>();
      const calledFunctions: string[] = [];

      for (let i = 0; i < expandedLines.length; i++) {
        const line = expandedLines[i]!;

        const fnMatch = line.match(/^Function\s+([^\s]+)/i);
        if (fnMatch?.[1]) {
          expect(funcDepth, `Nested Function on expanded line ${i + 1}: ${line}`).toBe(0);
          funcDepth++;
          localFunctions.add(fnMatch[1].toLowerCase());
          continue;
        }
        if (/^FunctionEnd\b/i.test(line)) {
          expect(funcDepth, `Unexpected FunctionEnd on expanded line ${i + 1}`).toBeGreaterThan(0);
          funcDepth--;
          continue;
        }

        if (/^\$\{(?:If|IfNot)\}\b/i.test(line)) {
          logicIfDepth++;
        } else if (/^\$\{(?:Else|ElseIf|AndIf|AndIfNot|OrIf|OrIfNot)\}\b/i.test(line)) {
          expect(logicIfDepth, `LogicLib clause outside \${If} on expanded line ${i + 1}: ${line}`).toBeGreaterThan(0);
        } else if (/^\$\{EndIf\}\b/i.test(line)) {
          expect(logicIfDepth, `Unexpected \${EndIf} on expanded line ${i + 1}`).toBeGreaterThan(0);
          logicIfDepth--;
        }

        const varMatch = line.match(/^Var\s+(\/GLOBAL\s+)?([A-Za-z0-9_]+)/i);
        if (varMatch?.[2]) {
          const hasGlobal = Boolean(varMatch[1]);
          if (funcDepth === 0) {
            expect(hasGlobal, `Var /GLOBAL used outside Function on expanded line ${i + 1}`).toBe(false);
          } else {
            expect(hasGlobal, `Var without /GLOBAL used inside Function on expanded line ${i + 1}`).toBe(true);
          }
          localVars.add(varMatch[2].toLowerCase());
          continue;
        }

        const insertMatch = line.match(/^!insertmacro\s+([A-Za-z0-9_]+)/i);
        if (insertMatch?.[1]) {
          const target = insertMatch[1].toLowerCase();
          expect(
            templateMacros.has(target) || definedMacroNames.has(target),
            `!insertmacro targets unknown macro "${insertMatch[1]}"`,
          ).toBe(true);
        }

        const callMatch = line.match(/^Call\s+([A-Za-z0-9_.]+)/i);
        if (callMatch?.[1]) {
          calledFunctions.push(callMatch[1].toLowerCase());
        }
      }

      expect(funcDepth).toBe(0);
      expect(logicIfDepth).toBe(0);

      const activeCode = expandedLines.join('\n');

      // Every Call must resolve to a defined function in this pass
      for (const fn of calledFunctions) {
        expect(localFunctions.has(fn), `Call to undefined function "${fn}" in this pass`).toBe(true);
      }

      // Every declared Var in installer.nsh must be referenced in active code (warning 6000)
      for (const v of localVars) {
        const ref = new RegExp(`\\$${v}\\b`, 'i');
        expect(activeCode, `Declared Var $${v} is never referenced in active pass`).toMatch(ref);
      }

      // Every $var referenced in active code must exist (builtin, installer.nsh, or template var in this pass)
      const allAllowedVars = new Set([...NSIS_BUILTIN_VARS, ...localVars, ...templateVars]);
      for (const m of activeCode.matchAll(/(?<!\$)\$([A-Za-z0-9_]+)/g)) {
        const name = m[1]!.toLowerCase();
        expect(
          allAllowedVars.has(name),
          `Referenced variable "$${m[1]}" is not declared in this pass`,
        ).toBe(true);
      }

      // Every ${...} compile-time define/macro token in active code must be known
      const knownBraceTokens = new Set([
        'APP_EXECUTABLE_FILENAME',
        'UNINSTALL_FILENAME',
        'PRODUCT_NAME',
        'If', 'IfNot', 'Else', 'ElseIf', 'AndIf', 'AndIfNot', 'OrIf', 'OrIfNot', 'EndIf',
        'Silent', 'Errors', 'FileExists',
        'NSD_CreateLabel', 'NSD_CreateRadioButton', 'NSD_OnClick',
        'BM_GETCHECK', 'BM_SETCHECK', 'BST_CHECKED', 'WM_SETTEXT',
        'UAC_IsInnerInstance',
        'isUpdated', 'isForAllUsers', 'isForCurrentUser',
      ]);
      for (const m of activeCode.matchAll(/\$\{([^}]+)\}/g)) {
        expect(
          knownBraceTokens.has(m[1]!),
          `Unknown \${${m[1]}} define/macro token in installer.nsh`,
        ).toBe(true);
      }

      // Every defined Function must be referenced in active code (warning 6001)
      for (const fn of localFunctions) {
        const refPattern = new RegExp(
          `(?:MUI_PAGE_CUSTOMFUNCTION_PRE\\s+${fn}|Page\\s+custom\\s+(?:[^\\r\\n]*\\s)?${fn}|\\$\\{NSD_OnClick\\}\\s+\\S+\\s+${fn}|Call\\s+${fn})\\b`,
          'i',
        );
        expect(activeCode, `Defined Function "${fn}" is never referenced in active pass`).toMatch(refPattern);
      }
    },
  );
});
