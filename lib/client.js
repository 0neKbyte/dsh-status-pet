// dsh-status-pet — DSH 页面内的启动按钮（注册在左侧栏底部、设置旁边）
// 手写的小型客户端 bundle，不需要构建工具；只负责轮询桌宠状态和调用 Host 的同源小 API。
(function () {
  'use strict';
  var API = '/status-pet/api';

  function call(path, method) {
    return fetch(API + path, { method: method || 'GET', cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function makeFactory() {
    return function (require) {
      var React = require('react');
      var h = React.createElement;

      function PetGlyph(props) {
        var running = !!props.running;
        return h('span', { style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '18px', height: '18px', flex: '0 0 auto' } },
          h('svg', { width: 18, height: 18, viewBox: '0 0 36 36', 'aria-hidden': 'true', style: { display: 'block' } },
            h('path', { d: 'M7 20.5c0-5.6 4.4-9.5 10.4-9.5 5.8 0 9.8 3.5 10.6 8.4l4.2-2.8c.7-.45 1.6.1 1.5.95l-1 6.2c-.12.75-.9 1.2-1.6.9l-3.7-1.7c-1.8 4-5.4 6.55-10.4 6.55C10.9 29.5 7 26 7 20.5z', fill: running ? '#4263EB' : 'currentColor', opacity: running ? 1 : 0.72 }),
            h('path', { d: 'M9.6 23.4c1.7 2.6 4.6 4 8.1 4 3.7 0 6.7-1.5 8.5-4.3-2.4 1.5-5 2.2-8.2 2.2-3.1 0-5.9-.6-8.4-1.9z', fill: running ? '#DCE6FF' : 'none' }),
            h('circle', { cx: 15.2, cy: 19.1, r: 1.55, fill: running ? '#172554' : 'currentColor', opacity: running ? 1 : 0.72 })
          ),
          running
            ? h('span', { style: { position: 'absolute', right: '-2px', bottom: '-1px', width: '7px', height: '7px', borderRadius: '50%', background: '#10B981', boxShadow: '0 0 0 1.5px var(--dsh-bg-primary, #ffffff)' } })
            : h('span', { style: { position: 'absolute', right: '-1px', bottom: '0', width: '6px', height: '6px', borderRadius: '50%', background: '#94A3B8', boxShadow: '0 0 0 1.5px var(--dsh-bg-primary, #ffffff)' } })
        );
      }

      function PetLauncher(props) {
        var wide = !!props.wide;
        var pair = React.useState({ running: false, hidden: false, loaded: false, busy: false });
        var st = pair[0];
        var setState = pair[1];
        var aliveRef = React.useRef(true);

        React.useEffect(function () {
          aliveRef.current = true;
          function poll() {
            call('/status').then(function (d) {
              if (!aliveRef.current) return;
              setState(function (prev) {
                var next = d && d.ok
                  ? { running: !!d.running, hidden: !!d.hidden, loaded: true, busy: prev.busy }
                  : { running: prev.running, hidden: prev.hidden, loaded: true, busy: prev.busy };
                if (next.running === prev.running && next.hidden === prev.hidden && next.loaded === prev.loaded && next.busy === prev.busy) return prev;
                return next;
              });
            });
          }
          poll();
          var timer = setInterval(poll, 1800);
          return function () { aliveRef.current = false; clearInterval(timer); };
        }, []);

        function onClick() {
          if (st.busy) return;
          var action = st.running ? '/open-settings' : '/start';
          setState(function (p) { return { running: p.running, hidden: p.hidden, loaded: p.loaded, busy: true }; });
          call(action, 'POST').then(function (d) {
            if (!aliveRef.current) return;
            if (d && d.ok) setState({ running: true, hidden: false, loaded: true, busy: false });
            else setState(function (p) { return { running: p.running, hidden: p.hidden, loaded: true, busy: false }; });
          });
        }

        var label = !st.loaded ? '小鲸鱼桌宠' : st.running ? (st.hidden ? '桌宠在托盘' : '桌宠运行中') : '启动桌宠';
        var title = st.running ? '小鲸鱼进度桌宠运行中 · 点这里打开她的设置' : '启动小鲸鱼进度桌宠';
        var style = {
          display: 'inline-flex', alignItems: 'center', justifyContent: wide ? 'flex-start' : 'center',
          gap: wide ? '7px' : '0', height: '30px', width: wide ? 'auto' : '32px', minWidth: wide ? '0' : '32px',
          padding: wide ? '0 10px 0 8px' : '0', border: '1px solid ' + (st.running ? 'rgba(66,99,235,0.30)' : 'rgba(120,130,150,0.28)'),
          borderRadius: '10px', background: st.running ? 'rgba(66,99,235,0.11)' : 'rgba(120,130,150,0.08)',
          color: 'inherit', font: 'inherit', fontSize: '12.5px', fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap',
          cursor: st.busy ? 'progress' : 'pointer', opacity: st.busy ? 0.65 : 1, userSelect: 'none',
          transition: 'background 120ms ease, border-color 120ms ease',
        };
        return h('button', { type: 'button', onClick: onClick, title: title, 'aria-label': title, 'data-status': st.running ? 'running' : 'stopped', style: style },
          h(PetGlyph, { running: st.running }),
          wide ? h('span', null, label) : null
        );
      }

      return {
        inject: ['slots'],
        apply: function (ctx) {
          ctx.slots.inject('sidebar.footer.action', function () {
            return ctx.slots.register({ name: 'sidebar.footer.action', id: 'dsh-status-pet', order: 40, label: '小鲸鱼桌宠' }, PetLauncher);
          });
        },
      };
    };
  }

  window.__ModuleLoader__.load({ id: 'dsh-status-pet', factory: makeFactory() });
})();
