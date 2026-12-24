import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { validRule } from './src/lib/surfaceRules.js';

// Both platforms understand this presentation schema. Do not send source code,
// user data, arbitrary HTML, navigation targets, or deployment credentials.
export function presentation() {
  const rules = [];
  const sources = ['tokens', 'base', 'home', 'auth', 'glass', 'layout', 'study', 'course'];
  for (const path of [...sources.map(s => 'styles/' + s + '.css'), 'index.css']) {
    const css = readFileSync(new URL('./src/' + path, import.meta.url), 'utf8');
    postcss.parse(css).walkRules(rule => {
      const parent = rule.parent;
      if (parent.type !== 'root' &&
        !(parent.name === 'media' && parent.parent.type === 'root')) return;
      const media = parent.params || '';
      for (const selector of rule.selectors) {
        const declarations = rule.nodes.filter(n => n.type === 'decl' && !n.important)
          .map(n => [n.prop, n.value]).filter(pair => validRule([media, selector, [pair]]));
        if (declarations.length) rules.push([media, selector, declarations]);
      }
    });
  }
  if (!rules.length || rules.some(rule => !validRule(rule))) throw Error('Invalid screen styles');
  const result = JSON.stringify({ schema: 1, rules });
  if (Buffer.byteLength(result) > 160000) throw Error('Screen style budget exceeded');
  return result;
}

export default function appPresentation() {
  return {
    name: 'anytime-public-presentation', apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'app-surface-v1.json', source: presentation() });
    },
  };
}
