/* Client half of @local/adobe.
 *
 * 在 DSH web 里给 Adobe 操控面板：状态探测 / AE 脚本 / 动作库 / PS 脚本 / PR 脚本 / AE 渲染 / 设置。
 * 与宿主半 index.js 的 /adobe/api/* 同源通信（POST 带 X-Adobe: 1 头）。
 */
window.__ModuleLoader__.load({
  id: '@local/adobe',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;

    const NS = 'adobe';
    const PANEL_ID = 'adobe';
    const API = '/adobe/api/';

    const EN = {
      $locale: 'en',
      'Adobe 操控': 'Adobe Control',
      '状态': 'Status',
      'AE 脚本': 'AE Script',
      '动作库': 'Action Library',
      '执行': 'Run',
      '执行中…': 'Running…',
      '执行完成': 'Done',
      '填充示例参数': 'Fill sample params',
      '执行后保存工程': 'Save project after run',
      '只校验（不启动 AE）': 'Validate only (no AE)',
      '单动作 / 多步链': 'Single action / chain',
      '结果': 'Result',
      'PS 脚本': 'PS Script',
      'PR 脚本': 'PR Script',
      'AE 渲染': 'AE Render',
      '设置': 'Settings',
      '刷新状态': 'Refresh Status',
      '深度探测': 'Deep Probe',
      '检测 Adobe 应用并显示版本/路径': 'Detect Adobe apps and show version/path',
      '运行脚本': 'Run Script',
      '执行中…': 'Running…',
      '执行结果': 'Result',
      '清空': 'Clear',
      '工程文件路径': 'Project file path',
      '合成名（可选）': 'Comp name (optional)',
      '输出路径（可选）': 'Output path (optional)',
      '开始帧': 'Start frame',
      '结束帧': 'End frame',
      '帧步长': 'Frame step',
      '渲染中…': 'Rendering…',
      '开始渲染': 'Start Render',
      '未检测到': 'Not found',
      '已检测到': 'Found',
      '版本': 'Version',
      '路径': 'Path',
      '运行器': 'Runner',
      '搜索根目录': 'Search roots',
      '配置（只读展示，如需修改编辑 state/config.json）': 'Config (read-only; edit state/config.json to change)',
      'AE 脚本：在 After Effects 中以无界面方式一次性执行 ExtendScript(JSX)。代码体作为函数体，用 return 返回结果。': 'AE Script: run ExtendScript (JSX) once in After Effects headless. Code is a function body; return a serializable value.',
      'PS 脚本：在 Photoshop 中通过 COM(DoJavaScript) 执行 ExtendScript(JSX)，返回最后一个表达式结果。': 'PS Script: run ExtendScript (JSX) in Photoshop via COM (DoJavaScript); returns the last expression.',
      'PR 脚本：在 Premiere Pro 中通过 pymiere 执行 ExtendScript(JSX)。需要 pymiere 已安装并 PR 正在运行。': 'PR Script: run ExtendScript (JSX) in Premiere Pro via pymiere. Requires pymiere installed and PR running.',
      'aerender 命令行渲染 After Effects 工程。': 'Render an After Effects project via the aerender command line.',
      '完成': 'Done',
      '失败': 'Failed',
    };

    const page = { height: '100%', overflowY: 'auto', boxSizing: 'border-box', padding: '18px 22px 40px', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 13, lineHeight: 1.55 };
    const head = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 };
    const h1 = { fontSize: 16, fontWeight: 600, margin: 0 };
    const sub = { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 };
    const card = { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 10, padding: '12px 14px', marginTop: 12, background: 'var(--dsw-alias-bg-l1)' };
    const cardTitle = { fontSize: 13, fontWeight: 600, margin: '0 0 8px' };
    const row = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' };
    const btn = { height: 28, padding: '0 12px', borderRadius: 6, cursor: 'pointer', border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontSize: 12 };
    const btnPrimary = Object.assign({}, btn, { background: 'var(--dsw-alias-brand-primary)', color: '#fff', borderColor: 'transparent' });
    const input = { boxSizing: 'border-box', width: '100%', padding: '6px 8px', borderRadius: 6, fontSize: 12, border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)', fontFamily: 'inherit' };
    const mono = Object.assign({}, input, { fontFamily: 'ui-monospace, Consolas, monospace' });
    const small = Object.assign({}, input, { width: 90 });
    const ta = Object.assign({}, input, { minHeight: 120, resize: 'vertical' });
    const lbl = { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 2, display: 'block' };
    const pre = { margin: 0, padding: '8px 10px', borderRadius: 6, background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l1)', fontSize: 11, fontFamily: 'ui-monospace, Consolas, monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 260, overflow: 'auto' };
    const tabBtn = (active) => Object.assign({}, btn, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, background: active ? 'var(--dsw-alias-brand-primary)' : 'transparent', color: active ? '#fff' : 'var(--dsw-alias-label-secondary)', borderColor: active ? 'transparent' : 'var(--dsw-alias-border-l1)' });
    function chip(ok) { return { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 9px', borderRadius: 999, fontSize: 11, fontWeight: 600, color: '#fff', background: ok ? '#16a34a' : '#9ca3af' }; }

    async function api(path, opts) {
      opts = opts || {};
      const headers = Object.assign({ 'X-Adobe': '1' }, opts.headers || {});
      if (opts.body) headers['content-type'] = 'application/json';
      const res = await fetch(API + path, Object.assign({}, opts, { headers }));
      let data = null;
      try { data = await res.json(); } catch (e) { data = { ok: false, error: 'HTTP ' + res.status }; }
      return data;
    }

    function MsgBanner(m) {
      if (!m) return null;
      const style = { marginTop: 8, padding: '6px 10px', borderRadius: 6, fontSize: 12, background: m.kind === 'err' ? 'rgba(220,38,38,.12)' : m.kind === 'ok' ? 'rgba(22,163,74,.12)' : 'var(--dsw-alias-bg-l1)', color: m.kind === 'err' ? '#dc2626' : m.kind === 'ok' ? '#16a34a' : 'inherit' };
      return h('div', { style }, m.text);
    }

    function StatusTab() {
      const [st, setSt] = useState(null);
      const [busy, setBusy] = useState(false);
      const [msg, setMsg] = useState(null);

      const load = useCallback(async (deep) => {
        setBusy(true); setMsg(null);
        try {
          const d = await api('status' + (deep ? '?deep=1' : ''));
          if (d && d.ok) { setSt(d); setMsg({ kind: 'ok', text: '状态已刷新' }); }
          else { setMsg({ kind: 'err', text: (d && d.error) || '获取状态失败' }); }
        } catch (e) { setMsg({ kind: 'err', text: String((e && e.message) || e) }); }
        finally { setBusy(false); }
      }, []);

      useEffect(() => { load(false); }, [load]);

      function appRow(key, label) {
        const a = st && st.apps && st.apps[key];
        const found = a && a.found;
        return h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
          h('div', { style: { width: 96, fontWeight: 600 } }, label),
          h('span', { style: chip(!!found) }, found ? '已检测到' : '未检测到'),
          found ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', flex: 1, wordBreak: 'break-all' } },
            (a.version ? ('v' + a.version + '  ') : '') + (a.exe || '') + (a.aerender ? ('  [aerender: ' + a.aerender + ']') : '')) : h('div', { style: { flex: 1 } })
        );
      }

      return h('div', null,
        h('div', { style: row },
          h('button', { style: btnPrimary, disabled: busy, onClick: () => load(false) }, busy ? '刷新中…' : '刷新状态'),
          h('button', { style: btn, disabled: busy, onClick: () => load(true) }, '深度探测')
        ),
        h(MsgBanner, { m: msg }),
        h('div', { style: card },
          h('p', { style: cardTitle }, '应用检测'),
          appRow('ae', 'After Effects'),
          appRow('ps', 'Photoshop'),
          appRow('pr', 'Premiere Pro')
        ),
        st ? h('div', { style: card },
          h('p', { style: cardTitle }, '运行环境'),
          h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, 'platform: ' + (st.platform || '?')),
          st.config ? h('div', { style: { marginTop: 6 } },
            h('div', { style: lbl }, '搜索根目录'),
            h('pre', { style: pre }, JSON.stringify(st.config.searchRoots || [], null, 2))
          ) : null
        ) : null
      );
    }

    function ScriptTab(props) {
      const app = props.app; // 'ae' | 'ps' | 'pr'
      const title = props.title;
      const hint = props.hint;
      const [code, setCode] = useState(props.sample || '');
      const [busy, setBusy] = useState(false);
      const [result, setResult] = useState(null);
      const [msg, setMsg] = useState(null);

      const run = useCallback(async () => {
        if (!code.trim()) { setMsg({ kind: 'err', text: '脚本为空' }); return; }
        setBusy(true); setMsg(null); setResult(null);
        try {
          const d = await api(app + '/script', { method: 'POST', body: JSON.stringify({ code }) });
          setResult(d);
          setMsg(d && d.ok ? { kind: 'ok', text: '执行完成' } : { kind: 'err', text: (d && (d.error || '执行失败')) });
        } catch (e) { setMsg({ kind: 'err', text: String((e && e.message) || e) }); }
        finally { setBusy(false); }
      }, [app, code]);

      return h('div', null,
        h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 8px' } }, hint),
        h('div', null, h('label', { style: lbl }, title + ' (ExtendScript)')),
        h('textarea', { style: ta, value: code, onChange: (e) => setCode(e.target.value), spellCheck: false }),
        h('div', { style: Object.assign({}, row, { marginTop: 8 }) },
          h('button', { style: btnPrimary, disabled: busy, onClick: run }, busy ? '执行中…' : '运行脚本'),
          h('button', { style: btn, disabled: busy, onClick: () => { setCode(''); setResult(null); setMsg(null); } }, '清空')
        ),
        h(MsgBanner, { m: msg }),
        result ? h('div', { style: card },
          h('p', { style: cardTitle }, '执行结果'),
          h('pre', { style: pre }, JSON.stringify(result, null, 2))
        ) : null
      );
    }

    function RenderTab() {
      const [project, setProject] = useState('');
      const [comp, setComp] = useState('');
      const [output, setOutput] = useState('');
      const [startFrame, setStartFrame] = useState('');
      const [endFrame, setEndFrame] = useState('');
      const [frameStep, setFrameStep] = useState('');
      const [busy, setBusy] = useState(false);
      const [result, setResult] = useState(null);
      const [msg, setMsg] = useState(null);

      const run = useCallback(async () => {
        if (!project.trim()) { setMsg({ kind: 'err', text: '请填写工程文件路径' }); return; }
        setBusy(true); setMsg(null); setResult(null);
        const body = { project: project.trim() };
        if (comp.trim()) body.comp = comp.trim();
        if (output.trim()) body.output = output.trim();
        if (startFrame !== '') body.startFrame = Number(startFrame);
        if (endFrame !== '') body.endFrame = Number(endFrame);
        if (frameStep !== '') body.frameStep = Number(frameStep);
        try {
          const d = await api('ae/render', { method: 'POST', body: JSON.stringify(body) });
          setResult(d);
          setMsg(d && d.ok ? { kind: 'ok', text: '渲染完成' } : { kind: 'err', text: (d && (d.error || '渲染失败')) });
        } catch (e) { setMsg({ kind: 'err', text: String((e && e.message) || e) }); }
        finally { setBusy(false); }
      }, [project, comp, output, startFrame, endFrame, frameStep]);

      return h('div', null,
        h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 8px' } }, 'aerender 命令行渲染 After Effects 工程。'),
        h('div', null, h('label', { style: lbl }, '工程文件路径'), h('input', { style: mono, value: project, onChange: (e) => setProject(e.target.value), placeholder: 'D:\\path\\project.aep' })),
        h('div', { style: Object.assign({}, row, { marginTop: 8 }) },
          h('div', { style: { flex: '1 1 200px' } }, h('label', { style: lbl }, '合成名（可选）'), h('input', { style: input, value: comp, onChange: (e) => setComp(e.target.value) })),
          h('div', { style: { flex: '1 1 200px' } }, h('label', { style: lbl }, '输出路径（可选）'), h('input', { style: mono, value: output, onChange: (e) => setOutput(e.target.value) }))
        ),
        h('div', { style: Object.assign({}, row, { marginTop: 8 }) },
          h('div', null, h('label', { style: lbl }, '开始帧'), h('input', { style: small, value: startFrame, onChange: (e) => setStartFrame(e.target.value) })),
          h('div', null, h('label', { style: lbl }, '结束帧'), h('input', { style: small, value: endFrame, onChange: (e) => setEndFrame(e.target.value) })),
          h('div', null, h('label', { style: lbl }, '帧步长'), h('input', { style: small, value: frameStep, onChange: (e) => setFrameStep(e.target.value) }))
        ),
        h('div', { style: Object.assign({}, row, { marginTop: 10 }) },
          h('button', { style: btnPrimary, disabled: busy, onClick: run }, busy ? '渲染中…' : '开始渲染')
        ),
        h(MsgBanner, { m: msg }),
        result ? h('div', { style: card }, h('p', { style: cardTitle }, '渲染结果'), h('pre', { style: pre }, JSON.stringify(result, null, 2))) : null
      );
    }

    function ActionsTab() {
      const [list, setList] = useState([]);
      const [name, setName] = useState('');
      const [params, setParams] = useState('{}');
      const [project, setProject] = useState('');
      const [saveOn, setSaveOn] = useState(false);
      const [dryRun, setDryRun] = useState(false);
      const [steps, setSteps] = useState('');
      const [busy, setBusy] = useState(false);
      const [out, setOut] = useState(null);
      const [msg, setMsg] = useState(null);

      useEffect(() => {
        (async () => {
          try {
            const d = await api('ae/actions');
            if (d && d.ok) { setList(d.actions || []); if (d.actions && d.actions[0]) setName(d.actions[0].name); }
            else setMsg({ kind: 'err', text: (d && d.error) || '动作列表加载失败' });
          } catch (e) { setMsg({ kind: 'err', text: String((e && e.message) || e) }); }
        })();
      }, []);

      const cur = list.find((a) => a.name === name) || null;

      function fillSample() {
        if (!cur) return;
        const p = {};
        const meta = cur.params || {};
        Object.keys(meta).forEach((k) => {
          const t = String(meta[k] || '');
          p[k] = /bool/i.test(t) ? false : (/array|\[/i.test(t) ? [] : (/num/i.test(t) ? 0 : ''));
        });
        (cur.required || []).forEach((k) => { if (p[k] === '') p[k] = (k === 'comp' ? 'Scene' : k + '_1'); });
        setParams(JSON.stringify(p, null, 2));
      }

      const run = useCallback(async () => {
        setBusy(true); setMsg(null); setOut(null);
        try {
          let body;
          if (steps.trim()) {
            let arr;
            try { arr = JSON.parse(steps); } catch (e) { throw new Error('steps JSON 解析失败：' + e.message); }
            body = { steps: arr };
          } else {
            let p = {};
            if (params.trim()) { try { p = JSON.parse(params); } catch (e) { throw new Error('params JSON 解析失败：' + e.message); } }
            if (!name) throw new Error('先选一个动作');
            body = { name: name, params: p };
          }
          if (project.trim()) body.project = project.trim();
          if (saveOn) body.save = true;
          if (dryRun) body.dryRun = true;
          const d = await api('ae/action', { method: 'POST', body: JSON.stringify(body) });
          setOut(d);
          const failed = d && typeof d.failedSteps === 'number' && d.failedSteps > 0;
          setMsg({ kind: (d && d.ok) ? 'ok' : 'err', text: (d && d.ok) ? '执行完成' : ((d && d.error) || (failed ? ('有 ' + d.failedSteps + ' 步失败') : '执行失败')) });
        } catch (e) { setMsg({ kind: 'err', text: String((e && e.message) || e) }); }
        finally { setBusy(false); }
      }, [name, params, project, saveOn, dryRun, steps]);

      const paramRows = cur ? Object.keys(cur.params || {}) : [];
      const reqSet = {};
      if (cur) (cur.required || []).forEach((k) => { reqSet[k] = true; });

      return h('div', null,
        h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 8px' } },
          '高层动作：不用写 ExtendScript。除 comp.create 外都要给 comp（名或 id）并用 layers:[…] 或 all:true 指定范围；steps 非空时按多步链执行（一次 AE 启动跑完，有失败则不落盘）。'),
        h('div', { style: card },
          h('p', { style: cardTitle }, '单动作 / 多步链'),
          h('div', { style: row },
            h('select', { style: Object.assign({}, input, { width: 220 }), value: name, onChange: (e) => setName(e.target.value), disabled: !!steps.trim() },
              list.map((a) => h('option', { key: a.name, value: a.name }, a.name))
            ),
            h('button', { style: btn, onClick: fillSample, disabled: !cur || !!steps.trim() }, '填充示例参数'),
            cur ? h('span', { style: sub }, cur.summary || '') : null
          ),
          cur && paramRows.length ? h('div', { style: { marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: '2px 14px', fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
            paramRows.map((k) => h('span', { key: k }, h('b', { style: { color: reqSet[k] ? '#dc2626' : 'inherit' } }, k), ' : ' + String(cur.params[k])))
          ) : null,
          h('div', { style: { marginTop: 8 } },
            h('label', { style: lbl }, 'params（JSON）'),
            h('textarea', { style: Object.assign({}, mono, { minHeight: 110, resize: 'vertical' }), value: params, onChange: (e) => setParams(e.target.value), disabled: !!steps.trim() })
          ),
          h('div', { style: { marginTop: 8 } },
            h('label', { style: lbl }, 'steps（JSON 数组，填了就按链跑，忽略上面的单动作）'),
            h('textarea', { style: Object.assign({}, mono, { minHeight: 80, resize: 'vertical' }), value: steps, onChange: (e) => setSteps(e.target.value), placeholder: '[{"name":"marker.add","params":{"comp":"Scene","times":[1],"comment":"x"}}]' })
          ),
          h('div', { style: Object.assign({}, row, { marginTop: 8 }) },
            h('div', { style: { flex: '1 1 320px' } },
              h('label', { style: lbl }, '工程文件 .aep（可选：先打开它）'),
              h('input', { style: mono, value: project, onChange: (e) => setProject(e.target.value), placeholder: 'D:/work/a.aep' })
            ),
            h('label', { style: Object.assign({}, sub, { display: 'flex', alignItems: 'center', gap: 6 }) },
              h('input', { type: 'checkbox', checked: saveOn, onChange: (e) => setSaveOn(e.target.checked) }), '执行后保存工程'
            ),
            h('label', { style: Object.assign({}, sub, { display: 'flex', alignItems: 'center', gap: 6 }) },
              h('input', { type: 'checkbox', checked: dryRun, onChange: (e) => setDryRun(e.target.checked) }), '只校验（不启动 AE）'
            ),
            h('button', { style: btnPrimary, disabled: busy, onClick: run }, busy ? '执行中…' : '执行')
          )
        ),
        h(MsgBanner, { m: msg }),
        out ? h('div', { style: card },
          h('p', { style: cardTitle }, '结果'),
          out.project ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 } },
            'opened: ' + (out.project.opened || '—') + '   saved: ' + (out.project.saved || '—') + (out.project.saveSkipped ? ('   ⚠ ' + out.project.saveSkipped) : '')
          ) : null,
          h('pre', { style: pre }, JSON.stringify(out, null, 2))
        ) : null
      );
    }

    function SettingsTab() {
      const [st, setSt] = useState(null);
      const [busy, setBusy] = useState(false);
      useEffect(() => { (async () => { setBusy(true); try { setSt(await api('status')); } catch (e) { /* ignore */ } finally { setBusy(false); } })(); }, []);
      return h('div', null,
        h('p', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: '0 0 8px' } }, '配置（只读展示，如需修改编辑 state/config.json）'),
        busy ? h('div', { style: sub }, '加载中…') : h('pre', { style: pre }, JSON.stringify(st && st.config ? st.config : {}, null, 2))
      );
    }

    const TABS = [
      ['status', '状态'],
      ['ae', 'AE 脚本'],
      ['actions', '动作库'],
      ['ps', 'PS 脚本'],
      ['pr', 'PR 脚本'],
      ['render', 'AE 渲染'],
      ['settings', '设置'],
    ];

    const AE_SAMPLE = "// 示例：返回当前项目信息\nvar proj = app.project;\nreturn { project: proj.file ? proj.file.fsName : null, items: proj.numItems };";
    const PS_SAMPLE = "// 示例：返回文档信息\nvar d = app.activeDocument;\nreturn { name: d.name, width: d.width, height: d.height };";
    const PR_SAMPLE = "// 示例：返回当前项目名\nvar p = app.project;\nreturn { name: p.name, path: p.path };";

    function AdobePanel() {
      const [tab, setTab] = useState('status');
      return h('div', { style: page },
        h('div', { style: head },
          h('h1', { style: h1 }, 'Adobe 操控'),
          h('span', { style: sub }, 'AE · PS · PR · AI 驱动')
        ),
        h('div', { style: { display: 'flex', gap: 4, marginTop: 4 } },
          TABS.map(([k, label]) => h('button', { key: k, style: tabBtn(tab === k), onClick: () => setTab(k) }, label))
        ),
        h('div', { style: { marginTop: 12 } },
          tab === 'status' ? h(StatusTab) :
          tab === 'ae' ? h(ScriptTab, { app: 'ae', title: 'AE 脚本', hint: 'AE 脚本：在 After Effects 中以无界面方式一次性执行 ExtendScript(JSX)。代码体作为函数体，用 return 返回结果。', sample: AE_SAMPLE }) :
          tab === 'actions' ? h(ActionsTab) :
          tab === 'ps' ? h(ScriptTab, { app: 'ps', title: 'PS 脚本', hint: 'PS 脚本：在 Photoshop 中通过 COM(DoJavaScript) 执行 ExtendScript(JSX)，返回最后一个表达式结果。', sample: PS_SAMPLE }) :
          tab === 'pr' ? h(ScriptTab, { app: 'pr', title: 'PR 脚本', hint: 'PR 脚本：在 Premiere Pro 中通过 pymiere 执行 ExtendScript(JSX)。需要 pymiere 已安装并 PR 正在运行。', sample: PR_SAMPLE }) :
          tab === 'render' ? h(RenderTab) :
          h(SettingsTab)
        )
      );
    }

    const Icon = () => h('svg', { width: 20, height: 20, viewBox: '0 0 64 64', 'aria-hidden': 'true' },
      h('rect', { x: 4, y: 4, width: 56, height: 56, rx: 12, fill: '#1f6feb' }),
      h('path', { d: 'M20 46 L32 18 L44 46 M25 38 h14', stroke: '#fff', strokeWidth: 4, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' })
    );

    return {
      inject: ['slots'],
      apply(ctx) {
        const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined;
        if (locale && typeof locale.register === 'function') {
          try { locale.register(NS, { zh: {}, en: EN }); } catch (e) { /* ignore */ }
        }
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, AdobePanel));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 24, label: 'Adobe 操控', locale: NS }, Icon));
      },
    };
  },
});
