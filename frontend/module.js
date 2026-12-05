(function () {
    'use strict';

    // 仅在论坛大厅页面模块路由上执行，避免被其他注入场景误触发
    if (!window.module || window.module.id !== 'usdfan-pc-page-bbs-index') return;

    var RECENT_KEY = 'usdfan_bbs_index_recent_v1';
    var FOLD_KEY = 'usdfan_bbs_index_fold_v1';

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeUrl(url) {
        var s = String(url || '').trim();
        if (!s) return '';
        if (s.charAt(0) === '/' || s.indexOf('https://') === 0 || s.indexOf('http://') === 0) {
            return s;
        }
        return '';
    }

    function num(n) {
        var v = Number(n) || 0;
        if (v >= 10000) {
            var w = Math.round(v / 1000) / 10;
            return (w % 1 === 0 ? w.toFixed(0) : w.toFixed(1)) + '万';
        }
        return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    function ago(unixSecs, nowUnix) {
        var ts = Number(unixSecs) || 0;
        if (!ts) return '';
        var now = Number(nowUnix) || Math.floor(Date.now() / 1000);
        var diff = Math.max(0, now - ts);
        var min = Math.floor(diff / 60);
        if (min < 1) return '刚刚';
        if (min < 60) return min + '分钟前';
        if (min < 24 * 60) return Math.floor(min / 60) + '小时前';
        var d = new Date(ts * 1000);
        var nowD = new Date(now * 1000);
        var yest = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() - 1);
        var hh = String(d.getHours()).padStart(2, '0');
        var mm = String(d.getMinutes()).padStart(2, '0');
        if (
            d.getFullYear() === yest.getFullYear() &&
            d.getMonth() === yest.getMonth() &&
            d.getDate() === yest.getDate()
        ) {
            return '昨天 ' + hh + ':' + mm;
        }
        var mo = String(d.getMonth() + 1).padStart(2, '0');
        var da = String(d.getDate()).padStart(2, '0');
        if (d.getFullYear() === nowD.getFullYear()) {
            return mo + '-' + da;
        }
        return d.getFullYear() + '-' + mo + '-' + da;
    }

    function hl(text, kw) {
        var str = String(text || '');
        if (!kw) return esc(str);
        var i = str.toLowerCase().indexOf(kw);
        if (i === -1) return esc(str);
        return esc(str.slice(0, i)) +
            '<mark class="fh-hit">' + esc(str.slice(i, i + kw.length)) + '</mark>' +
            esc(str.slice(i + kw.length));
    }

    function matches(b, kw) {
        if (!kw) return true;
        return ((b.name || '') + ' ' + (b.desc || '')).toLowerCase().indexOf(kw) !== -1;
    }

    function renderZoneIcon(icon) {
        var raw = String(icon || '').trim();
        if (raw && (raw.indexOf('http://') === 0 || raw.indexOf('https://') === 0 || raw.charAt(0) === '/')) {
            return '<img src="' + esc(raw) + '" alt="">';
        }
        if (raw && /^[A-Za-z0-9_\- ]+$/.test(raw)) {
            return '<i class="' + esc(raw) + '"></i>';
        }
        return '<i class="ri-layout-grid-line"></i>';
    }

    function readRecent() {
        try {
            var raw = localStorage.getItem(RECENT_KEY);
            var arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr.map(Number).filter(function (x) { return x > 0; }) : [];
        } catch (_e) {
            return [];
        }
    }

    function recordRecent(bid) {
        var id = Number(bid) || 0;
        if (!id) return;
        try {
            var list = readRecent().filter(function (x) { return x !== id; });
            list.unshift(id);
            localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 24)));
        } catch (_e) {}
    }

    function readFolded() {
        try {
            var raw = sessionStorage.getItem(FOLD_KEY);
            var obj = raw ? JSON.parse(raw) : {};
            return obj && typeof obj === 'object' ? obj : {};
        } catch (_e) {
            return {};
        }
    }

    function saveFolded(map) {
        try {
            sessionStorage.setItem(FOLD_KEY, JSON.stringify(map));
        } catch (_e) {}
    }

    function toastSuccess(msg) {
        if (window.LS && LS.ui && LS.ui.toast && LS.ui.toast.success) {
            LS.ui.toast.success(msg);
        }
    }

    function toastError(msg) {
        if (window.LS && LS.ui && LS.ui.toast && LS.ui.toast.error) {
            LS.ui.toast.error(msg);
        }
    }

    // 启动渲染：画页头、挂载页面主容器骨架、拉取大厅数据
    LS.header();

    var rootWrap = document.createElement('div');
    rootWrap.className = 'ls-page-content';
    var main = document.createElement('main');
    main.className = 'fa ls-bbs-hall';
    main.id = 'faMain';
    main.innerHTML = '<div class="fa-skel-bar"></div><div class="fa-skel-card"></div><div class="fa-skel-card"></div>';
    rootWrap.appendChild(main);

    var footerNode = document.querySelector('.ls-footer');
    if (footerNode && footerNode.parentNode) {
        footerNode.parentNode.insertBefore(rootWrap, footerNode);
    } else {
        document.body.appendChild(rootWrap);
    }

    var state = {
        data: null,
        kw: '',
        mode: 'follow',
        mineExpanded: false,
        folded: readFolded(),
        followBusy: {}
    };

    function boardById(id) {
        return state.data && state.data.boards ? state.data.boards[String(id)] : null;
    }

    function bbsLabel() {
        return (state.data && state.data.site && state.data.site.bbs_label) || '论坛';
    }

    function followBtn(b) {
        var on = !!b.followed;
        return '<button type="button" class="fh-follow' + (on ? ' is-on' : '') + '" data-follow="' + b.id + '">' +
            '<span class="fh-follow-on">' + (on ? '已关注' : '<i class="ri-add-line"></i>关注') + '</span>' +
            '<span class="fh-follow-off">取消关注</span></button>';
    }

    function gateTag(b) {
        if (!b.access) return '';
        return '<span class="fh-gate">' + esc(b.access.text) + '</span>';
    }

    function renderRow(b, kw) {
        var cfg = state.data.config || {};
        var showLatest = cfg.show_latest !== false;
        var showMods = cfg.show_mods !== false;
        var modsHtml = '';
        if (showMods && b.mods && b.mods.length) {
            modsHtml = '<p class="fa-b-m">版主：' + b.mods.map(function (m) {
                return esc(m.name);
            }).join('、') + '</p>';
        }

        var lastCol = '';
        if (showLatest) {
            var lastHtml;
            if (b.access) {
                lastHtml = '<div class="fa-last-lock"><i class="ri-lock-2-line"></i>内容仅对符合条件的用户可见</div>';
            } else if (b.latest) {
                var t = b.latest;
                var topicHref = safeUrl(t.path);
                var labelContent = t.label_html ? t.label_html : esc(t.label_text || '最新主题');
                var authorAv = safeUrl(t.author && t.author.avatar);
                var authorName = (t.author && t.author.name) || '匿名用户';
                var timeStr = ago(t.published_at, state.data.site.now_unix);
                lastHtml = '<a class="fa-last-t"' +
                    (topicHref ? ' href="' + esc(topicHref) + '"' : '') +
                    ' title="' + esc(t.label_text || '') + '" data-topic-link>' + labelContent + '</a>' +
                    '<div class="fa-last-u">' +
                    (authorAv ? '<img class="fh-uav" src="' + esc(authorAv) + '" width="18" height="18" alt="">' : '') +
                    '<span>' + esc(authorName) + '</span>' +
                    (timeStr ? '发布于 ' + esc(timeStr) : '') +
                    '</div>';
            } else {
                lastHtml = '<div class="fa-last-lock">暂无主题</div>';
            }
            lastCol = '<div class="fa-last">' + lastHtml + '</div>';
        }

        var av = safeUrl(b.avatar);
        var descHtml = b.desc ? '<p class="fa-b-d" dir="auto">' + hl(b.desc, kw) + '</p>' : '';

        return '<div class="fa-row" data-board="' + b.id + '">' +
            '<div class="fa-b">' +
            '<img class="fh-bav" src="' + esc(av) + '" width="48" height="48" alt="">' +
            '<div class="fa-b-t">' +
            '<div class="fa-b-n"><b dir="auto">' + hl(b.name, kw) + '</b>' + gateTag(b) + '</div>' +
            descHtml + modsHtml +
            '</div></div>' +
            '<span class="fa-n' + (b.today ? '' : ' is-zero') + '">' + num(b.today) + '</span>' +
            '<span class="fa-n">' + num(b.posts) + '</span>' +
            '<span class="fa-n fa-col-follows" data-follows="' + b.id + '">' + num(b.follows) + '</span>' +
            lastCol +
            followBtn(b) +
            '</div>';
    }

    function renderZone(z, kw) {
        var list = (z.board_ids || []).map(boardById).filter(function (b) {
            return b && matches(b, kw);
        });
        if (!list.length) return '';
        var today = list.reduce(function (n, b) { return n + (Number(b.today) || 0); }, 0);
        var isFolded = !kw && (state.folded.hasOwnProperty(z.id) ? !!state.folded[z.id] : !!z.default_fold);
        var label = bbsLabel();
        var showLatest = state.data.config.show_latest !== false;

        return '<section class="fa-card fa-zone' + (isFolded ? ' is-fold' : '') + '" data-zone="' + esc(z.id) + '">' +
            '<div class="fa-zone-h">' +
            '<span class="fa-zone-ic">' + renderZoneIcon(z.icon) + '</span>' +
            '<h2 dir="auto">' + esc(z.name) + '</h2>' +
            (z.desc ? '<p dir="auto">' + esc(z.desc) + '</p>' : '') +
            '<span class="fa-zone-meta">' + list.length + ' 个' + esc(label) + ' · 今日 ' + num(today) + '</span>' +
            '<button type="button" class="fa-zone-fold" title="' + (isFolded ? '展开' : '折叠') + '"><i class="ri-arrow-down-s-line"></i></button>' +
            '</div>' +
            '<div class="fa-cols"><span>' + esc(label) + '</span><span>今日</span><span>主题</span><span>关注</span>' +
            (showLatest ? '<span>最新主题</span>' : '') + '<span></span></div>' +
            list.map(function (b) { return renderRow(b, kw); }).join('') +
            '</section>';
    }

    function getMineIds(mode) {
        if (mode === 'recent') {
            return readRecent().filter(function (id) { return !!boardById(id); });
        }
        return (state.data.followed_ids || []).filter(function (id) {
            var b = boardById(id);
            return b && b.followed;
        });
    }

    function renderMineTitle(mode) {
        if (mode === 'recent') return '最近访问';
        if (!LS.is_login()) return '我关注的';
        var n = Math.max(getMineIds('follow').length, Number(state.data.followed_total) || 0);
        return '我关注的<em>' + n + '</em>';
    }

    function renderMineAll(mode) {
        if (mode === 'follow' && !LS.is_login()) return '';
        var ids = getMineIds(mode);
        if (ids.length <= 6) return '';
        if (state.mineExpanded) {
            return '<button type="button" class="fa-mine-all" data-mine-toggle>收起<i class="ri-arrow-up-s-line"></i></button>';
        }
        return '<button type="button" class="fa-mine-all" data-mine-toggle>查看全部<i class="ri-arrow-right-s-line"></i></button>';
    }

    function renderMineList(mode) {
        var label = bbsLabel();
        if (mode === 'follow' && !LS.is_login()) {
            return '<div class="fa-mine-none"><span>登录后查看关注的' + esc(label) + '</span>' +
                '<button type="button" class="fh-btn fh-btn-sm" data-open-login>立即登录</button></div>';
        }
        var ids = getMineIds(mode);
        if (!ids.length) {
            var emptyText = mode === 'recent'
                ? '暂无最近访问记录，点击下方任意' + esc(label) + '即可记录。'
                : '尚未关注任何' + esc(label) + '，在下方列表中点击「关注」即可添加。';
            return '<div class="fa-mine-none"><span>' + emptyText + '</span></div>';
        }
        var slice = state.mineExpanded ? ids : ids.slice(0, 6);
        return slice.map(function (id) {
            var b = boardById(id);
            var href = !b.access ? safeUrl(b.path) : '';
            return '<a class="fa-mine-i"' + (href ? ' href="' + esc(href) + '"' : '') + ' data-board="' + b.id + '">' +
                '<img class="fh-bav" src="' + esc(safeUrl(b.avatar)) + '" width="36" height="36" alt="">' +
                '<div><b dir="auto">' + esc(b.name) + '</b><small>' +
                (b.today ? '<span class="fa-mine-new">今日 ' + num(b.today) + '</span>' : '今日暂无新主题') +
                '</small></div></a>';
        }).join('');
    }

    function renderZonesHtml() {
        var kw = state.kw;
        var label = bbsLabel();
        var html = (state.data.zones || []).map(function (z) { return renderZone(z, kw); }).join('');
        if (html) return html;
        if (kw) {
            return '<div class="fa-card fa-empty"><div class="fh-empty"><i class="ri-search-2-line"></i>未找到名称或简介包含该关键词的' + esc(label) + '</div></div>';
        }
        return '<div class="fa-card fa-empty"><div class="fh-empty"><i class="ri-inbox-2-line"></i>暂无可展示的' + esc(label) + '</div></div>';
    }

    function renderPage() {
        var D = state.data;
        var cfg = D.config || {};
        var label = bbsLabel();
        main.classList.toggle('no-latest', cfg.show_latest === false);

        var topHtml = '';
        if (cfg.show_search !== false || cfg.show_stats !== false) {
            var searchHtml = cfg.show_search !== false
                ? '<label class="fh-search"><i class="ri-search-line"></i>' +
                  '<input type="text" placeholder="搜索' + esc(label) + '名称或简介" autocomplete="off">' +
                  '<button type="button" class="fh-search-x" aria-label="清除搜索"><i class="ri-close-circle-fill"></i></button></label>'
                : '<span></span>';
            var statHtml = cfg.show_stats !== false
                ? '<p class="fa-stat">' +
                  '<span>今日新增<b>' + num(D.total.today) + '</b></span>' +
                  '<span>主题<b>' + num(D.total.posts) + '</b></span>' +
                  '<span>' + esc(label) + '<b>' + D.total.boards + '</b></span></p>'
                : '';
            topHtml = '<div class="fa-top">' + searchHtml + statHtml + '</div>';
        }

        var mineHtml = '';
        if (cfg.show_mine !== false) {
            mineHtml = '<section class="fa-card fa-mine">' +
                '<div class="fa-mine-h">' +
                '<h2>' + renderMineTitle(state.mode) + '</h2>' +
                '<span class="fa-mine-more">' + renderMineAll(state.mode) + '</span>' +
                '<div class="fh-seg">' +
                '<button type="button" data-mode="follow"' + (state.mode === 'follow' ? ' class="is-on"' : '') + '>我关注的</button>' +
                '<button type="button" data-mode="recent"' + (state.mode === 'recent' ? ' class="is-on"' : '') + '>最近访问</button>' +
                '</div></div>' +
                '<div class="fa-mine-list">' + renderMineList(state.mode) + '</div>' +
                '</section>';
        }

        main.innerHTML = topHtml + mineHtml + '<div class="fa-zones">' + renderZonesHtml() + '</div>';
        bindSearch();
    }

    function redrawZones() {
        var el = main.querySelector('.fa-zones');
        if (el) el.innerHTML = renderZonesHtml();
    }

    function redrawMine() {
        var mineEl = main.querySelector('.fa-mine');
        if (!mineEl) return;
        var h2 = mineEl.querySelector('h2');
        var more = mineEl.querySelector('.fa-mine-more');
        var list = mineEl.querySelector('.fa-mine-list');
        if (h2) h2.innerHTML = renderMineTitle(state.mode);
        if (more) more.innerHTML = renderMineAll(state.mode);
        if (list) list.innerHTML = renderMineList(state.mode);
        var btns = mineEl.querySelectorAll('[data-mode]');
        for (var i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('is-on', btns[i].getAttribute('data-mode') === state.mode);
        }
    }

    function bindSearch() {
        var box = main.querySelector('.fh-search');
        if (!box) return;
        var input = box.querySelector('input');
        var x = box.querySelector('.fh-search-x');
        function fire() {
            box.classList.toggle('has-text', !!input.value);
            state.kw = input.value.trim().toLowerCase();
            redrawZones();
        }
        input.addEventListener('input', fire);
        if (x) {
            x.addEventListener('click', function () {
                input.value = '';
                fire();
                input.focus();
            });
        }
    }

    // =========================================================================
    // 访问条件弹窗（密码 / 付费 / VIP / 认证 / 登录）
    // =========================================================================
    function closeGate() {
        var nodes = document.querySelectorAll('body > .fh-mask[data-fh-gate], body > .fh-dialog[data-fh-gate]');
        for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    }

    function openGate(bid) {
        closeGate();
        var b = boardById(bid);
        if (!b || !b.access) return;
        var a = b.access;
        var isLogin = LS.is_login();
        var optHtml = '';
        var primaryBtnHtml = '';

        if (a.kind === 'password') {
            optHtml = '<div class="fh-dialog-opt"><i class="ri-lock-password-line"></i>' +
                '<input type="password" class="fh-dialog-pwd" maxlength="64" placeholder="请输入访问密码" autocomplete="off">' +
                '<button type="button" class="fh-btn fh-btn-primary fh-btn-sm" data-gate-submit="password" data-bid="' + b.id + '">验证并进入</button></div>';
        } else if (!isLogin) {
            optHtml = '<div class="fh-dialog-opt"><i class="ri-user-line"></i>' +
                '<span>' + esc(a.text) + '<small>登录后查看是否满足条件</small></span>' +
                '<button type="button" class="fh-btn fh-btn-primary fh-btn-sm" data-gate-submit="login" data-bid="' + b.id + '">立即登录</button></div>';
        } else if (a.kind === 'pay') {
            optHtml = '<div class="fh-dialog-opt"><i class="' + esc(a.icon || 'ri-wallet-3-line') + '"></i>' +
                '<span>' + esc(a.text) + '<small>' + esc(a.tip || '一次支付长期有效') + '</small></span>' +
                '<button type="button" class="fh-btn fh-btn-primary fh-btn-sm" data-gate-submit="pay" data-bid="' + b.id + '">支付并进入</button></div>';
        } else {
            optHtml = '<div class="fh-dialog-opt"><i class="' + esc(a.icon || 'ri-lock-2-line') + '"></i>' +
                '<span>' + esc(a.text) + '<small>' + esc(a.tip || '') + '</small></span>' +
                '<button type="button" class="fh-btn fh-btn-primary fh-btn-sm" data-gate-submit="visit" data-bid="' + b.id + '">' + esc(a.action || '前往查看') + '</button></div>';
        }

        if (a.kind === 'password' && safeUrl(b.path)) {
            primaryBtnHtml = '<a class="fh-btn" href="' + esc(safeUrl(b.path)) + '" data-gate-direct="' + b.id + '">已解锁直接进入</a>';
        }

        var mask = document.createElement('div');
        mask.className = 'fh-mask';
        mask.setAttribute('data-fh-gate', '1');
        mask.setAttribute('data-gate-close', '1');

        var dlg = document.createElement('div');
        dlg.className = 'fh-dialog';
        dlg.setAttribute('data-fh-gate', '1');
        dlg.innerHTML =
            '<div class="fh-dialog-h">' +
            '<img class="fh-bav" src="' + esc(safeUrl(b.avatar)) + '" width="44" height="44" alt="">' +
            '<div><b>' + esc(b.name) + '</b><small>主题 ' + num(b.posts) + ' · 关注 ' + num(b.follows) + '</small></div>' +
            '<button type="button" class="fh-dialog-x" data-gate-close="1" aria-label="关闭"><i class="ri-close-line"></i></button>' +
            '</div>' +
            '<div class="fh-dialog-b">' +
            '<p class="fh-dialog-tip">该' + esc(bbsLabel()) + '设有访问条件，满足后即可浏览与发布。</p>' +
            optHtml +
            '</div>' +
            '<div class="fh-dialog-f">' + primaryBtnHtml +
            '<button type="button" class="fh-btn" data-gate-close="1">暂不进入</button></div>';

        document.body.appendChild(mask);
        document.body.appendChild(dlg);
        if (window.LSLayer && typeof LSLayer.raise === 'function') {
            LSLayer.raise(mask);
            LSLayer.raise(dlg);
        }
        var pwdInput = dlg.querySelector('.fh-dialog-pwd');
        if (pwdInput) {
            pwdInput.focus();
            pwdInput.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter') {
                    var btn = dlg.querySelector('[data-gate-submit="password"]');
                    if (btn) btn.click();
                }
            });
        }
    }

    function submitGateAction(btn) {
        var kind = btn.getAttribute('data-gate-submit');
        var bid = Number(btn.getAttribute('data-bid')) || 0;
        var b = boardById(bid);
        if (!b) return;

        if (kind === 'login') {
            closeGate();
            if (LS.loginDialog && LS.loginDialog.open) LS.loginDialog.open();
            return;
        }
        if (kind === 'visit') {
            closeGate();
            recordRecent(b.id);
            var url = safeUrl(b.path);
            if (url) location.href = url;
            return;
        }
        if (btn.classList.contains('is-busy')) return;

        var payload = { action: kind, bbs_id: b.id };
        if (kind === 'password') {
            var dlg = btn.closest('.fh-dialog');
            var input = dlg ? dlg.querySelector('.fh-dialog-pwd') : null;
            var pwd = input ? input.value.trim() : '';
            if (!pwd) {
                toastError('请输入访问密码');
                if (input) input.focus();
                return;
            }
            payload.password = pwd;
        }

        btn.classList.add('is-busy');
        LS.request('/api/pc/bbs/power-action', payload).then(function (res) {
            btn.classList.remove('is-busy');
            if (res && res.code === 1) {
                closeGate();
                recordRecent(b.id);
                toastSuccess((res && res.msg) || '验证成功，正在进入...');
                var dest = safeUrl(b.path);
                if (dest) location.href = dest;
            } else {
                toastError((res && res.msg) || '验证失败，请稍后重试');
            }
        }).catch(function () {
            btn.classList.remove('is-busy');
            toastError('网络错误，请稍后重试');
        });
    }

    // =========================================================================
    // 关注 / 取消关注（实时调用 /api/bbs/follow）
    // =========================================================================
    function toggleFollow(bid) {
        var b = boardById(bid);
        if (!b) return;
        if (!LS.is_login()) {
            if (LS.loginDialog && LS.loginDialog.open) LS.loginDialog.open();
            return;
        }
        if (state.followBusy[b.id]) return;
        state.followBusy[b.id] = true;

        var btns = main.querySelectorAll('[data-follow="' + b.id + '"]');
        for (var i = 0; i < btns.length; i++) btns[i].classList.add('is-busy');

        LS.request('/api/bbs/follow', { bbs_id: b.id }).then(function (res) {
            delete state.followBusy[b.id];
            for (var k = 0; k < btns.length; k++) btns[k].classList.remove('is-busy');

            if (!res || res.code !== 1) {
                toastError((res && res.msg) || '操作失败');
                return;
            }
            var d = res.data || {};
            var isFollow = Number(d.is_follow) === 1 || d.is_follow === true;
            var wasFollow = !!b.followed;
            b.followed = isFollow;
            if (typeof d.follow_count === 'number') {
                b.follows = d.follow_count;
            } else if (isFollow !== wasFollow) {
                b.follows = Math.max(0, (Number(b.follows) || 0) + (isFollow ? 1 : -1));
            }

            // 同步 followed_ids 和计数
            var list = (state.data.followed_ids || []).filter(function (x) { return Number(x) !== b.id; });
            if (isFollow) list.unshift(b.id);
            state.data.followed_ids = list;
            if (isFollow !== wasFollow) {
                state.data.followed_total = Math.max(0, (Number(state.data.followed_total) || 0) + (isFollow ? 1 : -1));
            }

            var liveBtns = main.querySelectorAll('[data-follow="' + b.id + '"]');
            for (var j = 0; j < liveBtns.length; j++) {
                liveBtns[j].classList.toggle('is-on', isFollow);
                var onSpan = liveBtns[j].querySelector('.fh-follow-on');
                if (onSpan) onSpan.innerHTML = isFollow ? '已关注' : '<i class="ri-add-line"></i>关注';
            }
            var counts = main.querySelectorAll('[data-follows="' + b.id + '"]');
            for (var m = 0; m < counts.length; m++) {
                counts[m].textContent = num(b.follows);
            }
            if (state.mode === 'follow') redrawMine();
            toastSuccess(isFollow ? '已关注「' + b.name + '」' : '已取消关注「' + b.name + '」');
        }).catch(function () {
            delete state.followBusy[b.id];
            for (var k = 0; k < btns.length; k++) btns[k].classList.remove('is-busy');
            toastError('网络错误，请稍后重试');
        });
    }

    // =========================================================================
    // 事件委托
    // =========================================================================
    main.addEventListener('click', function (e) {
        var followBtnEl = e.target.closest('[data-follow]');
        if (followBtnEl) {
            e.preventDefault();
            e.stopPropagation();
            toggleFollow(followBtnEl.getAttribute('data-follow'));
            return;
        }

        if (e.target.closest('[data-open-login]')) {
            e.preventDefault();
            if (LS.loginDialog && LS.loginDialog.open) LS.loginDialog.open();
            return;
        }

        var foldBtn = e.target.closest('.fa-zone-fold');
        if (foldBtn) {
            var zEl = foldBtn.closest('.fa-zone');
            if (zEl) {
                var zid = zEl.getAttribute('data-zone');
                var next = !zEl.classList.contains('is-fold');
                state.folded[zid] = next;
                saveFolded(state.folded);
                zEl.classList.toggle('is-fold', next);
                foldBtn.setAttribute('title', next ? '展开' : '折叠');
            }
            return;
        }

        var modeBtn = e.target.closest('[data-mode]');
        if (modeBtn) {
            state.mode = modeBtn.getAttribute('data-mode');
            state.mineExpanded = false;
            redrawMine();
            return;
        }

        if (e.target.closest('[data-mine-toggle]')) {
            state.mineExpanded = !state.mineExpanded;
            redrawMine();
            return;
        }

        if (e.target.closest('[data-topic-link]')) {
            var parentRow = e.target.closest('[data-board]');
            if (parentRow) recordRecent(parentRow.getAttribute('data-board'));
            return;
        }

        var boardEl = e.target.closest('[data-board]');
        if (boardEl) {
            var bid = boardEl.getAttribute('data-board');
            var b = boardById(bid);
            if (!b) return;
            if (b.access) {
                e.preventDefault();
                openGate(b.id);
                return;
            }
            recordRecent(b.id);
            // 如果是 <a> 且用户按修饰键新标签打开，交给浏览器原生处理
            if (boardEl.tagName === 'A' && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) {
                return;
            }
            var dest = safeUrl(b.path);
            if (dest) {
                e.preventDefault();
                location.href = dest;
            }
        }
    });

    document.addEventListener('click', function (e) {
        if (e.target.closest('[data-gate-close]')) {
            closeGate();
            return;
        }
        var direct = e.target.closest('[data-gate-direct]');
        if (direct) {
            recordRecent(direct.getAttribute('data-gate-direct'));
            closeGate();
            return;
        }
        var sub = e.target.closest('[data-gate-submit]');
        if (sub) {
            e.preventDefault();
            submitGateAction(sub);
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeGate();
    });

    // 请求后端大厅数据
    LS.request(module.action_base + 'hall', {}, { api_type: 'full' }).then(function (res) {
        if (!res || res.code !== 1 || !res.data) {
            main.innerHTML = '<div class="fa-card fa-empty"><div class="fh-empty"><i class="ri-error-warning-line"></i>' +
                esc((res && res.msg) || '论坛大厅加载失败，请刷新重试') + '</div></div>';
            LS.footer();
            return;
        }
        state.data = res.data;
        if (state.data.site && state.data.site.name && document.title === state.data.site.name) {
            document.title = bbsLabel() + '大厅 - ' + state.data.site.name;
        }
        renderPage();
        LS.footer();
    }).catch(function () {
        main.innerHTML = '<div class="fa-card fa-empty"><div class="fh-empty"><i class="ri-wifi-off-line"></i>网络异常，论坛大厅加载失败</div></div>';
        LS.footer();
    });
}());
