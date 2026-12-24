import postcss, { type AtRule, type Declaration, type Node, type Plugin, type Root, type Rule } from 'postcss';

// Chrome 83-110 / Safari 14-16.1 discard declarations using color-mix(), `in <space>` gradient interpolation,
// dvh units, :where() selectors (Chrome 83-87), or @property initial-values (Chrome 83-84).
// Each affected declaration gets a plain fallback BEFORE it; modern browsers still apply the original after it.
const space = String.raw`(?:oklab|oklch|srgb-linear|srgb|lab|lch|hsl|hwb|display-p3|xyz(?:-d50|-d65)?)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?`;
const interpolationStart = new RegExp(String.raw`\(\s*in\s+${space}\s*,\s*`, 'g');
const interpolationHint = new RegExp(String.raw`\s+in\s+${space}(?=\s*(?:,|$))`, 'g');
const dvhUnit = /(\d+(?:\.\d+)?)dvh\b/gi;
const hasDvh = (value: string) => /\d+(?:\.\d+)?dvh\b/i.test(value);
const hasVh = (value: string) => /\d+(?:\.\d+)?vh\b/i.test(value);

function matchEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return i;
  }
  return -1;
}

function split(text: string, comma: boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (depth === 0 && (comma ? char === ',' : /\s/.test(char))) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function hex(color: string): number[] | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return undefined;
  const digits = match[1]!.length === 3 ? [...match[1]!].map((char) => char + char).join('') : match[1]!;
  return [0, 2, 4].map((index) => parseInt(digits.slice(index, index + 2), 16));
}

function parseRgb(color: string): number[] | undefined {
  const trimmed = color.trim();
  const fromHex = hex(trimmed);
  if (fromHex) return fromHex;
  const rgbComma = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbComma) {
    const alpha = rgbComma[4];
    if (alpha !== undefined && alpha !== '1' && alpha !== '100%') return undefined;
    return [Number(rgbComma[1]), Number(rgbComma[2]), Number(rgbComma[3])];
  }
  const rgbSpace = /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*([0-9.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbSpace) {
    const alpha = rgbSpace[4];
    if (alpha !== undefined && alpha !== '1' && alpha !== '100%') return undefined;
    return [Number(rgbSpace[1]), Number(rgbSpace[2]), Number(rgbSpace[3])];
  }
  return undefined;
}

function parseVarRef(value: string): { name: string; fallback?: string } | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith('var(') || !trimmed.endsWith(')')) return undefined;
  if (matchEnd(trimmed, 3) !== trimmed.length - 1) return undefined;
  const inner = trimmed.slice(4, -1).trim();
  const comma = (() => {
    let depth = 0;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner.charAt(i);
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ',' && depth === 0) return i;
    }
    return -1;
  })();
  const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
  if (!/^--[a-zA-Z0-9_-]+$/.test(name)) return undefined;
  const fallback = comma === -1 ? undefined : inner.slice(comma + 1).trim();
  return { name, fallback };
}

function stripLayerHack(selector: string): string {
  return selector.replace(/:not\(#\\#\)/g, '').trim();
}

function isUnconditionalRule(rule: Rule): boolean {
  for (let parent: Node | undefined = rule.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && (parent as AtRule).name !== 'layer') return false;
  }
  return true;
}

function collectThemeVars(root: Root): { lightVars: Map<string, string>; darkVars: Map<string, string> } {
  const lightVars = new Map<string, string>();
  const darkVars = new Map<string, string>();

  root.walkRules((rule) => {
    if (!isUnconditionalRule(rule)) return;
    const selectors = split(rule.selector, true).map(stripLayerHack);
    const isLight = selectors.some((sel) => /^:(?:root|host)$/i.test(sel));
    const isDark = selectors.some((sel) => /^(?::root)?\.dark$/i.test(sel) || /^\[data-theme=(?:"dark"|'dark'|dark)\]$/i.test(sel));
    if (!isLight && !isDark) return;

    rule.walkDecls((decl) => {
      if (!decl.prop.startsWith('--')) return;
      const val = decl.value.trim();
      if (!parseRgb(val) && !parseVarRef(val)) return;
      if (isLight) lightVars.set(decl.prop, val);
      if (isDark) darkVars.set(decl.prop, val);
    });
  });

  return { lightVars, darkVars };
}

function resolveRgb(name: string, vars: Map<string, string>, visited = new Set<string>()): number[] | undefined {
  if (visited.has(name)) return undefined;
  const raw = vars.get(name);
  if (!raw) return undefined;
  const direct = parseRgb(raw);
  if (direct) return direct;
  const ref = parseVarRef(raw);
  if (!ref) return undefined;
  visited.add(name);
  const resolved = resolveRgb(ref.name, vars, visited);
  if (resolved) return resolved;
  return ref.fallback ? parseRgb(ref.fallback) : undefined;
}

function collectColorMixTokens(root: Root): Set<string> {
  const tokens = new Set<string>();
  root.walkDecls((decl) => {
    if (!decl.value.includes('color-mix(')) return;
    for (const match of decl.value.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      tokens.add(match[1]!);
    }
  });
  return tokens;
}

function withAlpha(color: string, alpha: number, rgbTokens: Set<string>): string {
  const rounded = +alpha.toFixed(3);
  if (rounded <= 0) return 'transparent';
  const rgb = parseRgb(color);
  if (rgb) return `rgba(${rgb.join(', ')}, ${rounded})`;
  const ref = parseVarRef(color);
  if (ref) {
    if (rgbTokens.has(ref.name)) return `rgba(var(${ref.name}-rgb), ${rounded})`;
    if (ref.fallback) {
      const fallbackRgb = parseRgb(ref.fallback);
      if (fallbackRgb) return `rgba(${fallbackRgb.join(', ')}, ${rounded})`;
    }
  }
  return color;
}

function operand(text: string): { color: string; share: number | undefined } {
  const words = split(text, false);
  const index = words.findIndex((word) => /^[\d.]+%$/.test(word));
  return {
    color: words.filter((_word, position) => position !== index).join(' '),
    share: index === -1 ? undefined : parseFloat(words[index]!) / 100,
  };
}

function mixFallback(inner: string, rgbTokens: Set<string>): string {
  const [, first = '', second = ''] = split(inner, true);
  const a = operand(first);
  const b = operand(second);
  const x = a.share ?? (b.share === undefined ? 0.5 : 1 - b.share);
  const y = b.share ?? 1 - x;
  const sum = x + y || 1;
  const wa = x / sum;
  const wb = y / sum;
  if (/^transparent$/i.test(b.color)) return withAlpha(a.color, wa, rgbTokens);
  if (/^transparent$/i.test(a.color)) return withAlpha(b.color, wb, rgbTokens);
  const ca = parseRgb(a.color);
  const cb = parseRgb(b.color);
  if (ca && cb) return `rgb(${ca.map((value, i) => Math.round(value * wa + cb[i]! * wb)).join(', ')})`;
  return wb > wa ? b.color : a.color;
}

function replaceMixes(value: string, rgbTokens: Set<string>): string {
  let next = value;
  for (let at = next.indexOf('color-mix('); at !== -1; at = next.indexOf('color-mix(')) {
    const open = at + 'color-mix'.length;
    const end = matchEnd(next, open);
    if (end === -1) break;
    next = next.slice(0, at) + mixFallback(replaceMixes(next.slice(open + 1, end), rgbTokens), rgbTokens) + next.slice(end + 1);
  }
  return next;
}

const needsFallback = (value: string) => value.includes('color-mix(') || value.search(interpolationStart) >= 0 || value.search(interpolationHint) >= 0;
const legacyValue = (value: string, rgbTokens: Set<string>) => replaceMixes(value, rgbTokens).replace(interpolationStart, '(').replace(interpolationHint, '');

/** Finds the first unescaped `:where(` index in a selector string. */
function findUnescapedWhere(selector: string): number {
  for (let i = selector.indexOf(':where('); i !== -1; i = selector.indexOf(':where(', i + 1)) {
    if (i === 0 || selector.charAt(i - 1) !== '\\') return i;
  }
  return -1;
}

/** Unwraps `:where(...)` pseudo-classes so Chrome 83-87 can parse the selector. */
function expandWhereSelector(selector: string): string {
  if (findUnescapedWhere(selector) === -1) return selector;
  const items = split(selector, true);
  const out: string[] = [];
  for (const item of items) {
    let current = [item];
    while (current.some((s) => findUnescapedWhere(s) !== -1)) {
      const next: string[] = [];
      for (const s of current) {
        const idx = findUnescapedWhere(s);
        if (idx === -1) {
          next.push(s);
          continue;
        }
        const open = idx + ':where'.length;
        const end = matchEnd(s, open);
        if (end === -1) {
          next.push(s);
          continue;
        }
        const prefix = s.slice(0, idx);
        const inner = s.slice(open + 1, end);
        const suffix = s.slice(end + 1);
        const parts = split(inner, true);
        for (const part of parts) {
          next.push(`${prefix}${part}${suffix}`);
        }
      }
      current = next;
    }
    out.push(...current);
  }
  return out.join(', ');
}

/** A feature-guarded @supports block only applies where the feature exists, so it needs no inline fallback. */
function underSupports(node: Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && (parent as AtRule).name === 'supports' && needsFallback((parent as AtRule).params)) return true;
  }
  return false;
}

function skipRule(rule: Node): boolean {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type !== 'atrule') continue;
    const at = parent as AtRule;
    if (/keyframes$/i.test(at.name) || (at.name === 'supports' && /^not\b/i.test(at.params))) return true;
  }
  return false;
}

function transformFunction(prop: string, value: string): string | undefined {
  const words = split(value, false);
  if (words.length === 0 || words.length > 3 || words.some((word) => /^(none|initial|inherit|unset)$/i.test(word))) return undefined;
  if (prop === 'rotate') return words.length === 1 ? `rotate(${words[0]})` : undefined;
  const args = words.join(', ');
  if (prop === 'scale') return words.length === 3 ? `scale3d(${args})` : `scale(${args})`;
  return words.length === 3 ? `translate3d(${args})` : `translate(${args})`;
}

export function legacyCssFallbacks(): Plugin {
  return {
    postcssPlugin: 'dailyos-legacy-css-fallbacks',
    OnceExit(root) {
      // 1. Unwrap :where(...) selectors so Chrome 83-87 parse dark mode and Tailwind v4 utilities.
      root.walkRules((rule) => {
        if (findUnescapedWhere(rule.selector) !== -1) {
          rule.selector = expandWhereSelector(rule.selector);
        }
      });

      // 2. Collect theme color tokens from :root and .dark, resolve chains, and synthesize --*-rgb variables.
      const { lightVars, darkVars } = collectThemeVars(root);
      const darkScope = new Map([...lightVars, ...darkVars]);
      const mixTokens = collectColorMixTokens(root);
      const rgbTokens = new Set<string>();
      const lightRgbDecls: Array<{ prop: string; value: string }> = [];
      const darkRgbDecls: Array<{ prop: string; value: string }> = [];

      for (const token of [...mixTokens].sort()) {
        const lightRgb = resolveRgb(token, lightVars);
        const darkRgb = resolveRgb(token, darkScope);
        if (!lightRgb && !darkRgb) continue;
        rgbTokens.add(token);
        const rgbProp = `${token}-rgb`;
        if (lightRgb) lightRgbDecls.push({ prop: rgbProp, value: lightRgb.join(', ') });
        if (darkRgb && (!lightRgb || darkRgb.join(', ') !== lightRgb.join(', '))) {
          darkRgbDecls.push({ prop: rgbProp, value: darkRgb.join(', ') });
        }
      }

      // 3. Collect @property initial-value defaults for Chrome 83-84 (which ignore @property).
      const propertyDefaults = new Map<string, string>();
      root.walkAtRules('property', (atRule) => {
        const prop = atRule.params.trim();
        if (!prop.startsWith('--')) return;
        atRule.walkDecls('initial-value', (decl) => {
          if (decl.value.trim().length > 0 && !propertyDefaults.has(prop)) {
            propertyDefaults.set(prop, decl.value.trim());
          }
        });
      });

      // 4. Upgrade Tailwind v4's @supports (color: color-mix(...)) paired fallback rules so legacy browsers
      // receive rgba(var(--token-rgb), <alpha>) instead of an opaque var(--token) fallback.
      root.walkAtRules('supports', (atRule) => {
        if (!atRule.params.includes('color-mix(')) return;
        atRule.walkRules((rule) => {
          rule.walkDecls((decl) => {
            if (!decl.value.includes('color-mix(')) return;
            const fallbackVal = legacyValue(decl.value, rgbTokens);
            if (fallbackVal === decl.value || !/\brgba?\(/i.test(fallbackVal)) return;

            const prev = atRule.prev();
            if (prev && prev.type === 'rule' && (prev as Rule).selector === rule.selector) {
              const existing = (prev as Rule).nodes.find(
                (node): node is Declaration => node.type === 'decl' && node.prop === decl.prop,
              );
              if (existing) existing.value = fallbackVal;
              else (prev as Rule).append({ prop: decl.prop, value: fallbackVal });
            } else {
              const fallbackRule = postcss.rule({ selector: rule.selector });
              fallbackRule.append({ prop: decl.prop, value: fallbackVal });
              atRule.before(fallbackRule);
            }
          });
        });
      });

      // 5. Emit preceding fallbacks for unguarded color-mix(), `in <space>` gradients, and dvh declarations.
      root.walkDecls((decl) => {
        if (!decl.prop.startsWith('--') && decl.prop !== 'content' && hasDvh(decl.value)) {
          const siblings = decl.parent?.nodes ?? [];
          const coveredDvh = siblings
            .slice(0, siblings.indexOf(decl))
            .some((node) => node.type === 'decl' && node.prop === decl.prop && !hasDvh(node.value) && hasVh(node.value));
          if (!coveredDvh) {
            const vhValue = decl.value.replace(dvhUnit, '$1vh');
            if (vhValue !== decl.value) decl.before(decl.clone({ value: vhValue }));
          }
        }

        if (!needsFallback(decl.value) || underSupports(decl)) return;
        if (decl.prop.startsWith('--')) {
          // A repeated custom property would simply override the original, so gate the plain value on
          // gradient interpolation support instead (e.g. Tailwind's --tw-gradient-position: ... in oklab).
          const owner = decl.parent;
          if (!owner || owner.type !== 'rule' || decl.value.search(interpolationHint) < 0) return;
          const plain = legacyValue(decl.value, rgbTokens);
          if (plain === decl.value) return;
          const fallback = postcss.rule({ selector: (owner as Rule).selector });
          fallback.append({ prop: decl.prop, value: plain });
          const guard = postcss.atRule({ name: 'supports', params: 'not (background-image: linear-gradient(in oklab, red, blue))' });
          guard.append(fallback);
          owner.after(guard);
          return;
        }
        const siblings = decl.parent?.nodes ?? [];
        const covered = siblings
          .slice(0, siblings.indexOf(decl))
          .some((node) => node.type === 'decl' && node.prop === decl.prop && !needsFallback(node.value) && !/^transparent$/i.test(node.value.trim()));
        if (covered) return;
        const value = legacyValue(decl.value, rgbTokens);
        if (value !== decl.value) decl.before(decl.clone({ value }));
      });

      // 6. Prepend synthesized :root (@property defaults + light RGB channels) and .dark (dark RGB channels).
      if (darkRgbDecls.length > 0) {
        const darkRule = postcss.rule({ selector: ':root.dark, .dark, [data-theme="dark"]' });
        for (const decl of darkRgbDecls) darkRule.append(decl);
        root.prepend(darkRule);
      }
      if (propertyDefaults.size > 0 || lightRgbDecls.length > 0) {
        const rootRule = postcss.rule({ selector: ':root' });
        for (const [prop, value] of propertyDefaults) rootRule.append({ prop, value });
        for (const decl of lightRgbDecls) rootRule.append(decl);
        root.prepend(rootRule);
      }

      // 7. Chrome < 104 ignores translate/rotate/scale; mirror them as `transform` only where they are unsupported.
      root.walkRules((rule) => {
        if (skipRule(rule)) return;
        const functions = (['translate', 'rotate', 'scale'] as const).flatMap((prop) => {
          const decl = rule.nodes.filter((node): node is Declaration => node.type === 'decl' && node.prop === prop).pop();
          const fn = decl && transformFunction(prop, decl.value);
          return fn ? [fn] : [];
        });
        if (functions.length === 0) return;
        const fallback = postcss.rule({ selector: rule.selector });
        fallback.append({ prop: 'transform', value: functions.join(' ') });
        const guard = postcss.atRule({ name: 'supports', params: 'not (translate: 0)' });
        guard.append(fallback);
        rule.after(guard);
      });
    },
  };
}
legacyCssFallbacks.postcss = true;
