// 客户端入口冒烟：不依赖浏览器，证明 client.js 能加载、factory 能跑、apply 会注册
// 用法：node verify-client.mjs
import fs from 'node:fs';

const code = fs.readFileSync(new URL('./client.js', import.meta.url), 'utf8');
let captured = null;
const fakeRequire = (m) => {
  if (m === 'react') {
    const React = { createElement: () => null };
    React.useState = (v) => [v, () => {}];
    React.useEffect = () => {};
    React.useCallback = (f) => f;
    React.useMemo = (f) => f();
    return React;
  }
  throw new Error('未知 require: ' + m);
};
const fakeWindow = { __ModuleLoader__: { load: (def) => { captured = def; } } };
new Function('window', code)(fakeWindow);
if (!captured) throw new Error('__ModuleLoader__.load 没被调用');
if (captured.id !== '@local/adobe') throw new Error('id 不对: ' + captured.id);
const mod = captured.factory(fakeRequire);
if (!mod || typeof mod.apply !== 'function') throw new Error('factory 未返回 apply');
if (!Array.isArray(mod.inject) || !mod.inject.includes('slots')) throw new Error('inject 缺 slots');

const regs = [];
const ctx = { slots: {}, get: () => undefined };
ctx.slots.inject = (_n, f) => f();
ctx.slots.register = (x) => { regs.push(x); return () => {}; };
mod.apply(ctx);
const names = regs.map((r) => r.name + ':' + (r.key || r.id));
if (!names.includes('main:adobe')) throw new Error('没注册 main 面板: ' + names.join(','));
if (!names.some((n) => n.startsWith('sidebar.panellist'))) throw new Error('没注册侧边栏: ' + names.join(','));

// 面板必须包含动作库 tab（字符串级检查；渲染效果只能在真实页面看）
if (!code.includes("'actions'") || !code.includes('Action Library')) throw new Error('动作库 tab 未接线');
if (!code.includes("api('ae/action'")) throw new Error('面板没有调用 ae/action 路由');

console.log('PASS client-smoke: id=' + captured.id + ' 注册=' + names.join(' , '));
