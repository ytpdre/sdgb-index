(function (window, document) {
    'use strict';

    var KEY = 'handsome-reading-settings';
    var defaults = { font: '', line: '', width: '' };
    var progress = null;
    var raf = 0;
    var activeId = null;
    var resume = null;

    function reduced() {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    function readSettings() {
        try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(KEY) || '{}')); }
        catch (e) { return Object.assign({}, defaults); }
    }
    function saveSettings(settings) {
        try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {}
    }
    function content() { return document.querySelector('#post-content'); }
    function entry() {
        var root = content();
        return root && root.querySelector('.entry-content');
    }
    function applySettings() {
        var root = content(), body = entry();
        if (!root || !body) return;
        var settings = readSettings();
        root.classList.toggle('reading-font-large', settings.font === 'large');
        root.classList.toggle('reading-line-relaxed', settings.line === 'relaxed');
        root.classList.toggle('reading-width-wide', settings.width === 'wide');
        var panel = root.closest('#post-panel') || document;
        var states = { font: settings.font === 'large', line: settings.line === 'relaxed', width: settings.width === 'wide' };
        Object.keys(states).forEach(function (action) {
            var control = panel.querySelector('[data-reading-action="' + action + '"]');
            if (control) control.setAttribute('aria-pressed', states[action] ? 'true' : 'false');
        });
    }
    function persistScroll() {
        var root = content();
        if (!root || !activeId) return;
        var max = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
        var ratio = Math.min(0.95, Math.max(0.1, (window.pageYOffset || 0) / max));
        try { sessionStorage.setItem('handsome-reading-progress:' + activeId, String(ratio)); } catch (e) {}
    }
    function readScroll(id) {
        try {
            var value = parseFloat(sessionStorage.getItem('handsome-reading-progress:' + id));
            return isFinite(value) ? Math.min(.95, Math.max(.1, value)) : null;
        } catch (e) { return null; }
    }
    function updateProgress() {
        raf = 0;
        var root = content();
        if (!root || !progress) return;
        var max = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
        var ratio = Math.min(1, Math.max(0, (window.pageYOffset || 0) / max));
        progress.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
        progress.classList.toggle('is-visible', max > window.innerHeight * 1.45 && ratio > 0.005);
    }
    function scheduleProgress() {
        if (!raf) raf = window.requestAnimationFrame(updateProgress);
    }
    function hideResume() {
        if (resume && resume.parentNode) resume.parentNode.removeChild(resume);
        resume = null;
    }
    function maybeResume(id) {
        hideResume();
        var ratio = readScroll(id);
        if (ratio === null || ratio < .12 || ratio > .94 || window.location.hash) return;
        resume = document.createElement('div');
        resume.className = 'reading-resume';
        resume.innerHTML = '<span>继续阅读 · ' + Math.round(ratio * 100) + '%</span><button type="button">继续</button><button type="button" aria-label="关闭">×</button>';
        resume.querySelector('button').addEventListener('click', function () {
            var max = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
            window.scrollTo({ top: max * ratio, behavior: reduced() ? 'auto' : 'smooth' });
            hideResume();
        });
        resume.querySelectorAll('button')[1].addEventListener('click', hideResume);
        document.body.appendChild(resume);
    }
    function bindTools() {
        if (document.documentElement.dataset.readingToolsBound === '1') return;
        document.documentElement.dataset.readingToolsBound = '1';
        document.addEventListener('click', function (event) {
            var target = event.target.closest && event.target.closest('[data-reading-action]');
            var root = content();
            var panel = target && target.closest('#post-panel');
            if (!target || !root || !panel || !panel.contains(root)) return;
            event.preventDefault();
            var settings = readSettings(), action = target.getAttribute('data-reading-action');
            if (action === 'font') settings.font = settings.font === 'large' ? '' : 'large';
            if (action === 'line') settings.line = settings.line === 'relaxed' ? '' : 'relaxed';
            if (action === 'width') settings.width = settings.width === 'wide' ? '' : 'wide';
            if (action === 'reset') settings = Object.assign({}, defaults);
            saveSettings(settings);
            applySettings();
            scheduleProgress();
        });
    }
    function refresh() {
        var root = content();
        if (!root) {
            activeId = null;
            if (progress) progress.classList.remove('is-visible');
            hideResume();
            return;
        }
        var nextId = root.getAttribute('data-reading-id') || window.location.pathname;
        if (activeId !== nextId) {
            persistScroll();
            activeId = nextId;
            applySettings();
            bindTools();
            maybeResume(nextId);
        } else {
            applySettings();
            bindTools();
        }
        scheduleProgress();
    }
    function boot() {
        progress = document.getElementById('reading-progress');
        if (!progress) {
            progress = document.createElement('div');
            progress.id = 'reading-progress';
            document.body.appendChild(progress);
        }
        refresh();
        window.addEventListener('scroll', function () { persistScroll(); scheduleProgress(); }, { passive: true });
        window.addEventListener('resize', scheduleProgress, { passive: true });
        if (window.ResizeObserver) new ResizeObserver(scheduleProgress).observe(document.body);
        if (window.jQuery) {
            window.jQuery(document).off('pjax:end.readingEnhance').on('pjax:end.readingEnhance', function () { window.setTimeout(refresh, 0); });
            window.jQuery(document).off('pjax:send.readingEnhance').on('pjax:send.readingEnhance', persistScroll);
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})(window, document);
