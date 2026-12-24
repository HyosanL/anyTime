// Only public presentation fields are shared. No URLs, CSS escapes, user
// content selectors, positioning overlays, scripts or arbitrary declarations.
const scope = /^(?::root )?\.(?:tt|home|exam|tabbar|board|course|post|prof|room|search|card|page-header|install-banner|app-banners)(?:[-.\w :>+~]*)$/;
const tokens = /^:root(?:\[data-theme="dark"\])?$/;
const property = /^(?:color|background-color|border(?:-radius|-color|-width)?|padding(?:-(?:top|right|bottom|left|inline|block))?|margin(?:-(?:top|right|bottom|left|inline|block))?|gap|row-gap|column-gap|font-size|font-weight|line-height|letter-spacing|text-align|align-items|justify-content|flex-wrap|overflow-wrap|word-break|white-space|min-height|min-width|max-width|grid-template-columns|box-shadow)$/;
const theme = /^--(?:bg|surface|card|card-hover|card-active|text|text-2|text-3|primary|border|accent|elevated|r-(sm|md|lg|full)|pad)$/;
const fn = /^(?:var|env|calc|min|max|clamp|rgb|rgba|hsl|hsla|color-mix|repeat|minmax)$/i;
export function validRule(rule) {
  if (!Array.isArray(rule) || rule.length !== 3) return false;
  const [media, target, pairs] = rule;
  if (typeof media !== 'string' || (media && !/^\((min|max)-(width|height): *\d{2,4}px\)$/.test(media))) return false;
  if (typeof target !== 'string' || target.length > 120 || !(scope.test(target) || tokens.test(target)) ||
      /::|:visited|:has|:before|:after/.test(target)) return false;
  return Array.isArray(pairs) && pairs.length > 0 && pairs.length <= 64 && pairs.every(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    const [key, value] = pair;
    return typeof key === 'string' && (tokens.test(target) ? theme : property).test(key) &&
      typeof value === 'string' && /^[a-zA-Z0-9#%., ()+*/_-]{1,220}$/.test(value) &&
      !value.includes('/*') && !/\d{5,}/.test(value) &&
      [...value.matchAll(/([a-zA-Z-]+) *\(/g)].every(match => fn.test(match[1]));
  });
}

export function renderSurface(text) {
  if (typeof text !== 'string' || text.length > 160000) throw Error('size');
  const data = JSON.parse(text);
  if (data?.schema !== 1 || !Array.isArray(data.rules) || !data.rules.length ||
      data.rules.length > 1500 || !data.rules.every(validRule)) throw Error('schema');
  return data.rules.map(([media, target, pairs]) => {
    const body = target + '{' + pairs.map(([k,v]) => k + ':' + v).join(';') + '}';
    return media ? '@media ' + media + '{' + body + '}' : body;
  }).join('\n');
}
