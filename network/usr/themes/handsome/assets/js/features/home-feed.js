(function ($) {
    'use strict';

    var feed = null;
    var loader = null;
    var loaderTimer = null;
    var resizeTimer = null;
    var failedPath = null;

    function $nav() { return $('.home-pagination'); }
    function $status() { return $('.home-load-status'); }

    function moveFooter() {
        var $content = $('#footer > .text-ellipsis, .text-ellipsis.aside-site-footer');
        var $footer = $('#footer');
        var $leftFooter = $('#left_footer');
        var canUseAside = window.matchMedia('(min-width: 768px)').matches && $leftFooter.length > 0;

        if (canUseAside) {
            $content.addClass('aside-site-footer').insertAfter($leftFooter);
            $footer.addClass('home-footer-moved');
            $leftFooter.addClass('home-footer-above');
            $leftFooter.parent().css('--aside-site-footer-height', $content.outerHeight() + 'px');
            return;
        }

        $content.removeClass('aside-site-footer').appendTo($footer);
        $footer.removeClass('home-footer-moved');
        $leftFooter.removeClass('home-footer-above');
        $leftFooter.parent().css('--aside-site-footer-height', '0px');
    }

    function destroyFeed() {
        if (feed) {
            try { feed.destroy(); } catch (e) {}
            feed = null;
        }
    }

    function setLoading(isLoading) {
        var $s = $status();
        if (!$s.length) return;
        $s.attr('aria-busy', isLoading ? 'true' : 'false');
        $s.find('.infinite-scroll-request').toggle(!!isLoading);
        if (isLoading) {
            failedPath = null;
            $s.find('.infinite-scroll-error, .infinite-scroll-last').hide();
            $s.show();
            return;
        }
        $s.find('.infinite-scroll-error, .infinite-scroll-last').hide();
        $s.hide();
    }

    function showError(path) {
        failedPath = path || $('.home-pagination .next a').attr('href') || null;
        var $s = $status();
        if (!$s.length) return;
        $s.attr('aria-busy', 'false');
        $s.find('.infinite-scroll-request, .infinite-scroll-last').hide();
        $s.find('.infinite-scroll-error').show();
        var $fallback = $s.find('.home-load-fallback');
        if (failedPath) {
            $fallback.attr('href', failedPath).prop('hidden', false);
        } else {
            $fallback.attr('href', '#').prop('hidden', true);
        }
        $s.show();
    }

    function showLast() {
        var $s = $status();
        if (!$s.length) return;
        $s.attr('aria-busy', 'false');
        $s.find('.infinite-scroll-request, .infinite-scroll-error').hide();
        $s.find('.infinite-scroll-last').show();
        $s.show();
    }

    function responseDocument(response) {
        if (!response) return null;
        if (response.querySelector) return response;
        if (typeof response === 'string') {
            try { return new DOMParser().parseFromString(response, 'text/html'); } catch (e) {}
        }
        return null;
    }

    function syncPagination(response) {
        var doc = responseDocument(response);
        var incoming = doc && doc.querySelector('.home-pagination');
        var current = document.querySelector('.home-pagination');
        if (incoming && current) {
            current.innerHTML = incoming.innerHTML;
            current.setAttribute('aria-label', incoming.getAttribute('aria-label') || '首页文章分页');
            return current.querySelector('.next a');
        }
        if (current) current.innerHTML = '';
        return null;
    }

    function refreshAppendedItems(items) {
        var $items = $(items || []);
        if (window.feather) window.feather.replace();
        $items.find('[data-toggle="tooltip"]').tooltip();

        if (window.LocalConst && LocalConst.LAZY_LOAD === '1' && $.fn.lazyload) {
            $items.find('.lazy').addBack('.lazy').lazyload({ effect: 'fadeIn', threshold: '500' });
        }

        function refreshWaterfall() {
            if ($('.water-fall-container').length) window.dispatchEvent(new Event('resize'));
        }
        if (window.imagesLoaded) window.imagesLoaded(items).on('always', refreshWaterfall);
        else refreshWaterfall();
    }

    function initFeed() {
        var list = document.querySelector('.post-list');
        var nextLink = document.querySelector('.home-pagination .next a');
        if (!list || !document.querySelector('.home-load-status')) {
            destroyFeed();
            return;
        }

        destroyFeed();
        failedPath = null;
        $('.home-load-fallback').prop('hidden', true);
        if (!nextLink) {
            $nav().show();
            showLast();
            return;
        }
        if (!window.InfiniteScroll) {
            $nav().show();
            showError(nextLink.getAttribute('href'));
            return;
        }

        feed = new window.InfiniteScroll(list, {
            path: '.home-pagination .next a',
            append: '.post-list > .single-post, .post-list > .panel-small, .post-list > .panel-picture',
            hideNav: '.home-pagination',
            status: '.home-load-status',
            history: false,
            scrollThreshold: 500
        });

        feed.on('request', function () { setLoading(true); });
        feed.on('append', function (response, path, items) {
            var next = syncPagination(response);
            failedPath = null;
            refreshAppendedItems(items);
            if (next) {
                $nav().hide();
                setLoading(false);
            } else {
                $nav().show();
                showLast();
            }
        });
        feed.on('last', showLast);
        feed.on('error', function (error, path) {
            try { feed.destroy(); } catch (e) {}
            feed = null;
            $nav().show();
            showError(path);
        });
    }

    function loadFeed() {
        if (!$('.home-pagination').length) {
            destroyFeed();
            return;
        }
        if (window.InfiniteScroll) {
            initFeed();
            return;
        }
        if (loader) return;
        var pending = $.Deferred();
        loader = pending;
        var script = document.createElement('script');
        script.src = LocalConst.STATIC_PATH + 'js/features/infinite-scroll.pkgd.min.js';
        script.onload = function () {
            window.clearTimeout(loaderTimer);
            loaderTimer = null;
            loader = null;
            pending.resolve();
        };
        script.onerror = function () {
            window.clearTimeout(loaderTimer);
            loaderTimer = null;
            loader = null;
            pending.reject();
        };
        document.head.appendChild(script);
        loaderTimer = window.setTimeout(function () {
            if (loader !== pending) return;
            loader = null;
            loaderTimer = null;
            pending.reject();
        }, 10000);
        pending.done(initFeed).fail(function () {
            $nav().show();
            showError($('.home-pagination .next a').attr('href'));
        });
    }

    function refresh() {
        moveFooter();
        loadFeed();
    }

    $(document).off('click.homeFeedRetry', '.home-load-retry').on('click.homeFeedRetry', '.home-load-retry', function () {
        if (failedPath) {
            $nav().show();
            loadFeed();
        } else {
            refresh();
        }
    });
    $(document).off('pjax:send.homeFeed').on('pjax:send.homeFeed', destroyFeed);
    $(document).off('pjax:end.homeFeed').on('pjax:end.homeFeed', function () { window.setTimeout(refresh, 0); });
    $(window).off('resize.homeFooter').on('resize.homeFooter', function () {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(moveFooter, 120);
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh);
    else window.setTimeout(refresh, 0);
})(jQuery);
