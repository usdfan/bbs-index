(function () {
    'use strict';

    var RECENT_KEY = 'usdfan_bbs_index_recent_v1';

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

    function hl(text, kw) {
        var str = String(text || '');
        if (!kw) return esc(str);
        var i = str.toLowerCase().indexOf(kw);
        if (i === -1) return esc(str);
        return esc(str.slice(0, i)) +
            '<mark class="mk-hit">' + esc(str.slice(i, i + kw.length)) + '</mark>' +
            esc(str.slice(i + kw.length));
    }

    function matches(b, kw) {
        if (!kw) return true;
        return ((b.name || '') + ' ' + (b.desc || '')).toLowerCase().indexOf(kw) !== -1;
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

    function toast(msg, kind) {
        if (!window.LS || !LS.ui || !LS.ui.toast) return;
        var fn = LS.ui.toast[kind || 'info'] || LS.ui.toast.info || LS.ui.toast.success;
        if (typeof fn === 'function') fn(msg);
    }

    function navigate(path) {
        var url = safeUrl(path);
        if (!url) return;
        if (window.LS && LS.router && typeof LS.router.push === 'function') {
            LS.router.push(url);
        } else {
            location.href = url;
        }
    }

    function bbsLabel(ctx) {
        return (ctx.data && ctx.data.site && ctx.data.site.bbs_label) || '论坛';
    }

    function boardById(ctx, id) {
        return ctx.data && ctx.data.boards ? ctx.data.boards[String(id)] : null;
    }

    function followLabel(on) {
        return on ? '已关注' : '<i class="ri-add-line"></i>关注';
    }

    function renderFollowBtn(b) {
        var on = !!b.followed;
        return '<button type="button" class="mk-follow' + (on ? ' is-on' : '') + '" data-follow="' + b.id + '">' +
            followLabel(on) + '</button>';
    }

    function renderRow(b, kw) {
        var meta = b.access
            ? '<span class="mk-gate">' + esc(b.access.text) + '</span>'
            : '<span class="mk-meta">今日 ' + num(b.today) + ' · 主题 ' + num(b.posts) +
              ' · 关注 <span data-follows="' + b.id + '">' + num(b.follows) + '</span></span>';
        var descHtml = b.desc ? '<div class="m1-d" dir="auto">' + hl(b.desc, kw) + '</div>' : '';
        return '<div class="m1-row" data-board="' + b.id + '">' +
            '<img class="mk-bav" src="' + esc(safeUrl(b.avatar)) + '" alt="">' +
            '<div class="m1-t">' +
            '<div class="m1-n" dir="auto">' + hl(b.name, kw) + '</div>' +
            descHtml + meta +
            '</div>' +
            renderFollowBtn(b) +
            '</div>';
    }

    function renderStrip(ctx) {
        var label = bbsLabel(ctx);
        if (ctx.mode === 'follow' && !LS.is_login()) {
            return '<div class="m1-guest"><span>登录后查看关注的' + esc(label) + '</span>' +
                '<button type="button" class="mk-btn mk-btn-sm" data-login="1">登录</button></div>';
        }
        var ids = ctx.mode === 'follow'
            ? (ctx.data.followed_ids || []).filter(function (id) {
                var b = boardById(ctx, id);
                return b && b.followed;
            })
            : readRecent().filter(function (id) { return !!boardById(ctx, id); });

        if (!ids.length) {
            var emptyTip = ctx.mode === 'recent'
                ? '暂无最近访问记录，点击下方任意' + esc(label) + '即可记录'
                : '尚未关注任何' + esc(label) + '，在下方列表点「关注」即可添加';
            return '<div class="m1-guest"><span>' + emptyTip + '</span></div>';
        }
        return '<div class="m1-strip">' + ids.map(function (id) {
            var b = boardById(ctx, id);
            return '<div class="m1-app" data-board="' + b.id + '">' +
                '<img class="mk-bav" src="' + esc(safeUrl(b.avatar)) + '" alt="">' +
                '<b dir="auto">' + esc(b.name) + '</b>' +
                '<small>' + (b.today ? '今日 ' + num(b.today) : '今日暂无') + '</small>' +
                '</div>';
        }).join('') + '</div>';
    }

    function renderBody(ctx) {
        var D = ctx.data;
        var cfg = D.config || {};
        var label = bbsLabel(ctx);
        var kw = ctx.kw;

        if (kw) {
            var hits = (D.order || []).map(function (id) { return boardById(ctx, id); })
                .filter(function (b) { return b && matches(b, kw); });
            if (!hits.length) {
                return '<div class="mk-empty"><i class="ri-search-2-line"></i>未找到名称或简介包含该关键词的' + esc(label) + '</div><div class="m1-end"></div>';
            }
            return '<div class="m1-zone-h"><div class="m1-zone-t"><h2>搜索结果</h2><span>' + hits.length + ' 个' + esc(label) + '</span></div></div>' +
                '<div class="m1-list">' + hits.map(function (b) { return renderRow(b, kw); }).join('') + '</div>' +
                '<div class="m1-end"></div>';
        }

        var sumHtml = '';
        if (cfg.show_stats !== false) {
            var datePrefix = (D.site && D.site.date_text) ? esc(D.site.date_text) + ' · ' : '';
            sumHtml = '<p class="m1-sum">' + datePrefix + '今日新增 <em>' + num(D.total.today) +
                '</em> 篇主题 · ' + D.total.boards + ' 个' + esc(label) + '</p>';
        }

        var mineHtml = '';
        if (cfg.show_mine !== false) {
            mineHtml = '<div class="m1-mine"><div class="m1-mine-h">' +
                '<button type="button" data-mode="follow"' + (ctx.mode === 'follow' ? ' class="is-on"' : '') + '>我关注的</button>' +
                '<button type="button" data-mode="recent"' + (ctx.mode === 'recent' ? ' class="is-on"' : '') + '>最近访问</button>' +
                '</div><div class="m1-strip-box">' + renderStrip(ctx) + '</div></div>';
        }

        var zonesHtml = (D.zones || []).map(function (z) {
            var list = (z.board_ids || []).map(function (id) { return boardById(ctx, id); }).filter(Boolean);
            if (!list.length) return '';
            var today = list.reduce(function (n, b) { return n + (Number(b.today) || 0); }, 0);
            return '<section data-zone="' + esc(z.id) + '">' +
                '<div class="m1-zone-h"><div class="m1-zone-t"><h2 dir="auto">' + esc(z.name) + '</h2>' +
                '<span>' + list.length + ' 个' + esc(label) + ' · 今日 ' + num(today) + '</span></div>' +
                (z.desc ? '<p dir="auto">' + esc(z.desc) + '</p>' : '') +
                '</div>' +
                '<div class="m1-list">' + list.map(function (b) { return renderRow(b, ''); }).join('') + '</div>' +
                '</section>';
        }).join('');

        if (!zonesHtml) {
            zonesHtml = '<div class="mk-empty"><i class="ri-inbox-2-line"></i>暂无可展示的' + esc(label) + '</div>';
        }

        return sumHtml + mineHtml + zonesHtml + '<div class="m1-end"></div>';
    }

    function renderShell(page, ctx) {
        var isTab = !!page.isTab;
        var hostHasNavbar = isTab && page.data && page.data.navbar && page.data.navbar.type === 'enabled';
        var showBack = !isTab && window.LS && LS.router && typeof LS.router.canBack === 'function' && LS.router.canBack();
        var showSearch = !ctx.data || !ctx.data.config || ctx.data.config.show_search !== false;
        var label = bbsLabel(ctx);

        var headHtml = '';
        if (showSearch || showBack) {
            var backHtml = showBack
                ? '<button type="button" class="mk-icon-btn ls-go-back" aria-label="返回"><i class="ri-arrow-left-s-line"></i></button>'
                : '';
            var searchHtml = showSearch
                ? '<label class="mk-search"><i class="ri-search-line"></i>' +
                  '<input type="text" placeholder="搜索' + esc(label) + '名称或简介" autocomplete="off">' +
                  '<button type="button" class="mk-search-x" aria-label="清除"><i class="ri-close-circle-fill"></i></button></label>'
                : '<span style="flex:1;font-size:16px;font-weight:600;padding:0 4px;">' + esc(label) + '大厅</span>';
            headHtml = '<div class="mk-head' + (hostHasNavbar ? ' is-subpage' : '') + '">' +
                '<div class="mk-bar' + (showBack ? ' has-back' : '') + '">' + backHtml + searchHtml + '</div></div>';
        }

        return '<div class="ls-mb-bbs-hall' + (isTab ? ' is-tab' : '') + '">' +
            '<div class="ls-page-scroller m1-scroller">' +
            headHtml +
            '<div class="m1-body">' + renderBody(ctx) + '</div>' +
            '</div></div>';
    }

    // =========================================================================
    // 底部访问提示弹层
    // =========================================================================
    function destroySheet(ctx) {
        if (ctx.sheetHost && ctx.sheetHost.parentNode) {
            ctx.sheetHost.parentNode.removeChild(ctx.sheetHost);
        }
        ctx.sheetHost = null;
    }

    function closeSheet(ctx) {
        if (!ctx.sheetHost) return;
        var host = ctx.sheetHost;
        host.classList.remove('is-show');
        setTimeout(function () {
            if (host.parentNode) host.parentNode.removeChild(host);
            if (ctx.sheetHost === host) ctx.sheetHost = null;
        }, 260);
    }

    function openAccessSheet(ctx, b) {
        destroySheet(ctx);
        var a = b.access;
        if (!a) return;
        var isLogin = LS.is_login();
        var optHtml = '';
        var actHtml = '';
        var directHtml = '';

        if (a.kind === 'password') {
            optHtml = '<div class="mk-ac-opt"><i class="ri-lock-password-line"></i>' +
                '<input type="password" class="mk-ac-pwd" maxlength="64" placeholder="请输入访问密码" autocomplete="off"></div>';
            actHtml = '<button type="button" class="mk-btn mk-btn-primary" data-gate-act="password" data-id="' + b.id + '">验证并进入</button>';
            if (safeUrl(b.path)) {
                directHtml = '<button type="button" class="mk-ac-direct" data-gate-act="visit" data-id="' + b.id + '">已解锁直接进入</button>';
            }
        } else if (!isLogin) {
            optHtml = '<div class="mk-ac-opt"><i class="ri-user-line"></i><span>' + esc(a.text) +
                '<small>登录后查看是否满足条件</small></span></div>';
            actHtml = '<button type="button" class="mk-btn mk-btn-primary" data-gate-act="login" data-id="' + b.id + '">立即登录</button>';
        } else if (a.kind === 'pay') {
            optHtml = '<div class="mk-ac-opt"><i class="' + esc(a.icon || 'ri-wallet-3-line') + '"></i><span>' + esc(a.text) +
                '<small>' + esc(a.tip || '一次支付长期有效') + '</small></span></div>';
            actHtml = '<button type="button" class="mk-btn mk-btn-primary" data-gate-act="pay" data-id="' + b.id + '">支付并进入</button>';
        } else {
            optHtml = '<div class="mk-ac-opt"><i class="' + esc(a.icon || 'ri-lock-2-line') + '"></i><span>' + esc(a.text) +
                '<small>' + esc(a.tip || '') + '</small></span></div>';
            actHtml = '<button type="button" class="mk-btn mk-btn-primary" data-gate-act="visit" data-id="' + b.id + '">' +
                esc(a.action || '前往查看') + '</button>';
        }

        var host = document.createElement('div');
        host.className = 'mk-sheet-host';
        host.innerHTML =
            '<div class="mk-mask" data-sheet-close="1"></div>' +
            '<div class="mk-sheet">' +
            '<div class="mk-grab"></div>' +
            '<button type="button" class="mk-sheet-x" data-sheet-close="1" aria-label="关闭"><i class="ri-close-line"></i></button>' +
            '<div class="mk-ac-h">' +
            '<img class="mk-bav" src="' + esc(safeUrl(b.avatar)) + '" width="44" height="44" alt="">' +
            '<div><b>' + esc(b.name) + '</b><small>主题 ' + num(b.posts) + ' · 关注 ' + num(b.follows) + '</small></div>' +
            '</div>' +
            '<p class="mk-ac-tip">该' + esc(bbsLabel(ctx)) + '设有访问条件，满足后即可浏览与发布。</p>' +
            optHtml +
            '<div class="mk-ac-f"><button type="button" class="mk-btn" data-sheet-close="1">暂不进入</button>' + actHtml + '</div>' +
            directHtml +
            '</div>';

        document.body.appendChild(host);
        if (window.LSLayer && typeof LSLayer.raise === 'function') {
            LSLayer.raise(host);
        }
        ctx.sheetHost = host;

        host.addEventListener('click', function (e) {
            if (e.target.closest('[data-sheet-close]')) {
                closeSheet(ctx);
                return;
            }
            var actBtn = e.target.closest('[data-gate-act]');
            if (!actBtn) return;
            var act = actBtn.getAttribute('data-gate-act');
            var bid = Number(actBtn.getAttribute('data-id')) || 0;
            var board = boardById(ctx, bid);
            if (!board) return;

            if (act === 'login') {
                closeSheet(ctx);
                navigate('/login');
                return;
            }
            if (act === 'visit') {
                closeSheet(ctx);
                recordRecent(board.id);
                navigate(board.path);
                return;
            }
            if (actBtn.classList.contains('is-busy')) return;

            var payload = { action: act, bbs_id: board.id };
            if (act === 'password') {
                var pwdEl = host.querySelector('.mk-ac-pwd');
                var pwd = pwdEl ? pwdEl.value.trim() : '';
                if (!pwd) {
                    toast('请输入访问密码', 'warning');
                    if (pwdEl) pwdEl.focus();
                    return;
                }
                payload.password = pwd;
            }

            actBtn.classList.add('is-busy');
            LS.request('/api/mb/bbs/power-action', payload).then(function (res) {
                actBtn.classList.remove('is-busy');
                if (res && res.code === 1) {
                    closeSheet(ctx);
                    recordRecent(board.id);
                    toast((res && res.msg) || '验证成功', 'success');
                    navigate(board.path);
                } else {
                    toast((res && res.msg) || '验证失败，请稍后重试', 'error');
                }
            }).catch(function () {
                actBtn.classList.remove('is-busy');
                toast('网络错误，请稍后重试', 'error');
            });
        });

        requestAnimationFrame(function () {
            host.classList.add('is-show');
        });
    }

    function toggleFollow(page, ctx, bid) {
        var b = boardById(ctx, bid);
        if (!b) return;
        if (!LS.is_login()) {
            toast('登录后即可关注' + bbsLabel(ctx), 'info');
            navigate('/login');
            return;
        }
        if (ctx.followBusy[b.id]) return;
        ctx.followBusy[b.id] = true;

        var btns = page.el.querySelectorAll('[data-follow="' + b.id + '"]');
        for (var i = 0; i < btns.length; i++) btns[i].classList.add('is-busy');

        LS.request('/api/bbs/follow', { bbs_id: b.id }).then(function (res) {
            delete ctx.followBusy[b.id];
            for (var k = 0; k < btns.length; k++) btns[k].classList.remove('is-busy');

            if (!res || res.code !== 1) {
                toast((res && res.msg) || '操作失败', 'error');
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

            var list = (ctx.data.followed_ids || []).filter(function (x) { return Number(x) !== b.id; });
            if (isFollow) list.unshift(b.id);
            ctx.data.followed_ids = list;

            var liveBtns = page.el.querySelectorAll('[data-follow="' + b.id + '"]');
            for (var j = 0; j < liveBtns.length; j++) {
                liveBtns[j].classList.toggle('is-on', isFollow);
                liveBtns[j].innerHTML = followLabel(isFollow);
            }
            var counts = page.el.querySelectorAll('[data-follows="' + b.id + '"]');
            for (var m = 0; m < counts.length; m++) {
                counts[m].textContent = num(b.follows);
            }
            var box = page.el.querySelector('.m1-strip-box');
            if (box && ctx.mode === 'follow') {
                box.innerHTML = renderStrip(ctx);
            }
            toast(isFollow ? '已关注「' + b.name + '」' : '已取消关注「' + b.name + '」', 'success');
        }).catch(function () {
            delete ctx.followBusy[b.id];
            for (var k = 0; k < btns.length; k++) btns[k].classList.remove('is-busy');
            toast('网络错误，请稍后重试', 'error');
        });
    }

    LS.page.registerModule({
        css: 'mobile.css',

        init: function (page) {
            var self = this;
            page._bbsHall = {
                data: null,
                mode: 'follow',
                kw: '',
                followBusy: {},
                sheetHost: null,
                loadedAt: 0
            };
            page.el.innerHTML = '<div class="ls-mb-bbs-hall' + (page.isTab ? ' is-tab' : '') + '">' +
                '<div class="ls-page-scroller m1-scroller">' +
                (LS.ui && LS.ui.loadingHtml ? LS.ui.loadingHtml('加载中...') : '<div class="mk-empty">加载中...</div>') +
                '</div></div>';

            return self.api('hall', {}).then(function (res) {
                var ctx = page._bbsHall;
                if (!ctx) return;
                if (!res || res.code !== 1 || !res.data) {
                    var msg = (res && res.msg) || '论坛大厅加载失败';
                    page.el.innerHTML = '<div class="ls-mb-bbs-hall' + (page.isTab ? ' is-tab' : '') + '">' +
                        '<div class="ls-page-scroller m1-scroller"><div class="mk-empty"><i class="ri-error-warning-line"></i>' +
                        esc(msg) + '</div></div></div>';
                    return;
                }
                ctx.data = res.data;
                ctx.loadedAt = Date.now();
                page.el.innerHTML = renderShell(page, ctx);
            }).catch(function () {
                page.el.innerHTML = '<div class="ls-mb-bbs-hall' + (page.isTab ? ' is-tab' : '') + '">' +
                    '<div class="ls-page-scroller m1-scroller"><div class="mk-empty"><i class="ri-wifi-off-line"></i>网络异常，请稍后重试</div></div></div>';
            });
        },

        onReady: function (page) {
            var ctx = page._bbsHall;
            if (!ctx || !ctx.data) return;

            var searchBox = page.el.querySelector('.mk-search');
            if (searchBox) {
                var input = searchBox.querySelector('input');
                var clearBtn = searchBox.querySelector('.mk-search-x');
                var fireSearch = function () {
                    searchBox.classList.toggle('has-text', !!input.value);
                    ctx.kw = input.value.trim().toLowerCase();
                    var bodyEl = page.el.querySelector('.m1-body');
                    if (bodyEl) bodyEl.innerHTML = renderBody(ctx);
                };
                input.addEventListener('input', fireSearch);
                if (clearBtn) {
                    clearBtn.addEventListener('click', function () {
                        input.value = '';
                        fireSearch();
                    });
                }
            }

            page.el.addEventListener('click', function (e) {
                var followBtn = e.target.closest('[data-follow]');
                if (followBtn) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleFollow(page, ctx, followBtn.getAttribute('data-follow'));
                    return;
                }

                var modeBtn = e.target.closest('[data-mode]');
                if (modeBtn) {
                    ctx.mode = modeBtn.getAttribute('data-mode');
                    var all = page.el.querySelectorAll('[data-mode]');
                    for (var i = 0; i < all.length; i++) {
                        all[i].classList.toggle('is-on', all[i] === modeBtn);
                    }
                    var stripBox = page.el.querySelector('.m1-strip-box');
                    if (stripBox) stripBox.innerHTML = renderStrip(ctx);
                    return;
                }

                if (e.target.closest('[data-login]')) {
                    navigate('/login');
                    return;
                }

                var boardEl = e.target.closest('[data-board]');
                if (boardEl) {
                    var b = boardById(ctx, boardEl.getAttribute('data-board'));
                    if (!b) return;
                    if (b.access) {
                        openAccessSheet(ctx, b);
                        return;
                    }
                    recordRecent(b.id);
                    navigate(b.path);
                }
            });
        },

        onShow: function (page) {
            var self = this;
            var ctx = page._bbsHall;
            if (!ctx || !ctx.data) return;

            // 返回页面时立即刷新「最近访问」横条
            if (ctx.mode === 'recent') {
                var stripBox = page.el.querySelector('.m1-strip-box');
                if (stripBox) stripBox.innerHTML = renderStrip(ctx);
            }

            // 若离开超过 3 秒，静默刷新一次大厅数据以同步在板块内变更的关注状态
            if (Date.now() - ctx.loadedAt > 3000) {
                ctx.loadedAt = Date.now();
                self.api('hall', {}).then(function (res) {
                    if (!page._bbsHall || !res || res.code !== 1 || !res.data) return;
                    ctx.data = res.data;
                    var bodyEl = page.el.querySelector('.m1-body');
                    if (bodyEl) bodyEl.innerHTML = renderBody(ctx);
                }).catch(function () {});
            }
        },

        onHide: function (page) {
            if (page._bbsHall) closeSheet(page._bbsHall);
        },

        onDestroy: function (page) {
            if (page._bbsHall) {
                destroySheet(page._bbsHall);
                page._bbsHall = null;
            }
        }
    });
}());
