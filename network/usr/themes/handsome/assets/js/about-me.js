(function () {
    'use strict';

    var root = document.documentElement;
    var body = document.body;
    var story = document.getElementById('about-story');
    if (!story || !body) {
        return;
    }

    var scenes = Array.prototype.slice.call(story.querySelectorAll('[data-scene]'));
    var progress = Array.prototype.slice.call(document.querySelectorAll('[data-about-go]'));
    var currentLabel = document.querySelector('[data-about-current]');
    var status = document.querySelector('[data-about-status]');
    var count = scenes.length;
    var sectionNames = ['about me', 'signal field', 'form and friction', 'network diary', 'save point'];
    var themeColors = ['#dff6ee', '#f4edd8', '#e9dcc4', '#0b0715', '#2d1c62'];
    var uiPalettes = [
        { ink: '#17383b', paper: 'rgba(255,255,255,.56)', border: 'rgba(23,56,59,.34)' },
        { ink: '#121212', paper: 'rgba(244,237,216,.86)', border: 'rgba(18,18,18,.38)' },
        { ink: '#181614', paper: 'rgba(233,220,196,.86)', border: 'rgba(24,22,20,.42)' },
        { ink: '#67f6ff', paper: 'rgba(11,7,21,.76)', border: 'rgba(103,246,255,.56)' },
        { ink: '#fff3c4', paper: 'rgba(33,20,69,.78)', border: 'rgba(98,230,224,.68)' }
    ];
    var decorSelectors = [
        '.fresh-orbit, .fresh-meteors, .fresh-stem',
        '.dot-field, .dot-orb, .scene-index',
        '.construct-beam, .construct-circle, .construct-side-label',
        '.glitch-scanlines, .glitch-crosshair, .glitch-footer',
        '.pixel-sky__band, .pixel-vapor-stars, .pixel-vapor-mountains, .pixel-vapor-city, .pixel-cloud, .pixel-grid, .pixel-vapor-label, .pixel-status'
    ];

    /* Chapter 01–03 one-shot motion settles gently; true loops stay linear. */
    var EASE_OUT = 'cubic-bezier(0, 0.634, 0.289, 0.989)';
    var EASE_IN_OUT = 'cubic-bezier(0, 0.634, 0.289, 0.989)';
    var WIPE_EASE = EASE_OUT;
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var reducedMotion = motionQuery ? motionQuery.matches : false;
    var active = 0;
    var transitioning = false;
    var transitionTarget = null;
    var pendingRequest = null;
    var wheelLocked = false;
    var wheelAmount = 0;
    var wheelResetTimer = 0;
    var unlockTimer = 0;
    var transitionToken = 0;
    var transitionTimers = [];
    var activeAnimations = [];
    var animatedNodes = [];
    var navigationLocked = false;
    var baseTransforms = typeof WeakMap === 'function' ? new WeakMap() : null;
    var baseOpacities = typeof WeakMap === 'function' ? new WeakMap() : null;
    var dotFieldController = null;
    var glitchController = null;
    var touchStart = null;
    var resizeTimer = 0;

    /* Cache each element's visible resting opacity before enhanced hidden states apply. */
    cacheSceneRestingOpacities();
    root.classList.add('about-enhanced');

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function prefersReducedMotion() {
        return reducedMotion;
    }

    function setTheme(index) {
        var palette = uiPalettes[index] || uiPalettes[0];
        body.setAttribute('data-about-scene', String(index));
        body.style.setProperty('--ui-ink', palette.ink);
        body.style.setProperty('--ui-paper', palette.paper);
        body.style.setProperty('--ui-border', palette.border);
        var themeMeta = document.querySelector('meta[name="theme-color"]');
        if (themeMeta) {
            themeMeta.setAttribute('content', themeColors[index] || themeColors[0]);
        }
    }

    function updateUrl(index) {
        if (!window.history || !window.history.replaceState) {
            return;
        }
        try {
            window.history.replaceState(null, '', '#chapter-' + (index + 1));
        } catch (error) {
            /* A locked-down webview can reject history updates; navigation still works. */
        }
    }

    function updateAccessibility(index) {
        var i;
        for (i = 0; i < scenes.length; i += 1) {
            var isActive = i === index;
            scenes[i].classList.toggle('is-active', isActive);
            scenes[i].setAttribute('aria-hidden', isActive ? 'false' : 'true');
            if ('inert' in scenes[i]) {
                scenes[i].inert = !isActive;
            }
        }
        for (i = 0; i < progress.length; i += 1) {
            if (i === index) {
                progress[i].setAttribute('aria-current', 'true');
            } else {
                progress[i].removeAttribute('aria-current');
            }
        }
        if (currentLabel) {
            currentLabel.textContent = ('0' + (index + 1)).slice(-2);
        }
        if (status) {
            status.textContent = 'Chapter ' + (index + 1) + ' of ' + count + ' — ' + sectionNames[index];
        }
    }

    function placeScene(index) {
        if (scenes[index]) {
            story.scrollTop = scenes[index].offsetTop;
        }
    }

    function commitScene(index, updateHistory) {
        active = clamp(index, 0, count - 1);
        setTheme(active);
        updateAccessibility(active);
        placeScene(active);
        if (dotFieldController) {
            dotFieldController.setActive(active === 1);
        }
        if (glitchController && active !== 3) {
            glitchController.setActive(false);
        }
        if (active !== 3) {
            clearGlitchPopupWall();
        }
        if (updateHistory !== false) {
            updateUrl(active);
        }
    }

    function readInitialScene() {
        var match = (window.location.hash || '').match(/(?:chapter|scene)-(\d+)/i);
        return match ? clamp(parseInt(match[1], 10) - 1, 0, count - 1) : 0;
    }

    function nextFrame(callback) {
        window.requestAnimationFrame(function () {
            window.requestAnimationFrame(callback);
        });
    }

    function schedule(callback, delay, token) {
        var timer = window.setTimeout(function () {
            if (token === transitionToken) {
                callback();
            }
        }, delay);
        transitionTimers.push(timer);
        return timer;
    }

    function clearTransitionTimers() {
        transitionTimers.forEach(function (timer) {
            window.clearTimeout(timer);
        });
        transitionTimers = [];
    }

    function trackAnimation(animation) {
        if (animation) {
            activeAnimations.push(animation);
        }
        return animation;
    }

    function cancelAnimations() {
        activeAnimations.forEach(function (animation) {
            try {
                animation.cancel();
            } catch (error) {}
        });
        activeAnimations = [];
    }

    function rememberNode(node) {
        if (animatedNodes.indexOf(node) === -1) {
            animatedNodes.push(node);
        }
    }

    function clearAnimatedNodeStyles() {
        animatedNodes.forEach(function (node) {
            node.style.removeProperty('opacity');
            node.style.removeProperty('transform');
            node.style.removeProperty('clip-path');
            node.style.removeProperty('will-change');
        });
        animatedNodes = [];
    }

    function revealPreparedScene(index) {
        if (scenes[index]) {
            scenes[index].classList.remove('is-entering');
        }
        sceneContent(index).concat(sceneDecor(index)).forEach(function (node) {
            node.style.removeProperty('opacity');
            node.style.removeProperty('transform');
            node.style.removeProperty('clip-path');
            node.style.removeProperty('will-change');
        });
    }

    function removeTransitionOverlays() {
        Array.prototype.slice.call(document.querySelectorAll('.about-transition')).forEach(function (overlay) {
            if (overlay.parentNode) {
                overlay.parentNode.removeChild(overlay);
            }
        });
    }

    function clearGlitchPopupWall() {
        var wall = document.querySelector('.glitch-popup-wall');
        if (!wall) {
            return;
        }
        wall.classList.remove('is-ready');
        wall.textContent = '';
    }

    function getBaseTransform(node) {
        if (baseTransforms && baseTransforms.has(node)) {
            return baseTransforms.get(node);
        }
        var value = window.getComputedStyle(node).transform;
        value = value && value !== 'none' ? value : '';
        if (baseTransforms) {
            baseTransforms.set(node, value);
        }
        return value;
    }

    function getBaseOpacity(node) {
        if (baseOpacities && baseOpacities.has(node)) {
            return baseOpacities.get(node);
        }
        var value = parseFloat(window.getComputedStyle(node).opacity);
        value = isFinite(value) ? value : 1;
        if (baseOpacities) {
            baseOpacities.set(node, value);
        }
        return value;
    }

    function cacheSceneRestingOpacities() {
        scenes.forEach(function (scene, index) {
            sceneContent(index).concat(sceneDecor(index)).forEach(function (node) {
                getBaseOpacity(node);
            });
        });
    }

    function transformFromState(base, state) {
        var parts = [];
        if (state.x || state.y) {
            parts.push('translate3d(' + (state.x || 0) + 'px,' + (state.y || 0) + 'px,0)');
        }
        if (state.scale && state.scale !== 1) {
            parts.push('scale(' + state.scale + ')');
        }
        if (base) {
            parts.push(base);
        }
        return parts.length ? parts.join(' ') : 'none';
    }

    function animateNode(node, keyframes, duration, delay, easing) {
        rememberNode(node);
        var usesClipPath = keyframes.some(function (frame) {
            return frame.clipPath !== undefined;
        });
        node.style.willChange = usesClipPath ? 'transform, opacity, clip-path' : 'transform, opacity';
        if (node.animate) {
            try {
                return trackAnimation(node.animate(keyframes, {
                    duration: duration,
                    delay: delay || 0,
                    easing: easing || EASE_OUT,
                    fill: 'both'
                }));
            } catch (error) {
                /* Fall through to the final visual state on older WebKit builds. */
            }
        }
        var last = keyframes[keyframes.length - 1] || {};
        if (last.transform !== undefined) {
            node.style.transform = last.transform;
        }
        if (last.opacity !== undefined) {
            node.style.opacity = last.opacity;
        }
        if (last.clipPath !== undefined) {
            node.style.clipPath = last.clipPath;
        }
        return null;
    }

    function animatePiece(piece, keyframes, duration, delay, easing) {
        if (!piece) {
            return null;
        }
        if (piece.animate) {
            try {
                return trackAnimation(piece.animate(keyframes, {
                    duration: duration,
                    delay: delay || 0,
                    easing: easing || EASE_OUT,
                    fill: 'both'
                }));
            } catch (error) {
                /* Fall through to a static state on older WebKit builds. */
            }
        }
        var last = keyframes[keyframes.length - 1] || {};
        if (last.transform !== undefined) {
            piece.style.transform = last.transform;
        }
        if (last.opacity !== undefined) {
            piece.style.opacity = last.opacity;
        }
        return null;
    }

    function createDotFieldController() {
        var canvas = document.querySelector('.dot-field');
        var scene = scenes[1];
        var context = canvas && canvas.getContext ? canvas.getContext('2d') : null;
        if (!canvas || !scene || !context) {
            return { setActive: function () {}, resize: function () {} };
        }

        var frame = 0;
        var activeField = false;
        var width = 0;
        var height = 0;
        var dpr = 1;
        var offset = 0;
        var lastTime = 0;
        var pointerX = -1000;
        var pointerY = -1000;
        var pointerActive = false;
        var finePointer = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

        function resize() {
            width = Math.max(1, scene.clientWidth);
            height = Math.max(1, scene.clientHeight);
            dpr = Math.min(2, window.devicePixelRatio || 1);
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            draw(lastTime || 0);
        }

        function draw(time) {
            var spacing = width < 680 ? 29 : 34;
            var baseRadius = width < 680 ? 3.0 : 3.6;
            var hoverRadius = width < 680 ? 72 : 118;
            /* A slow radial pulse ripples out from the scene centre so the field
             * breathes on its own (Kusama-style waves), independent of pointer. */
            var pulsePhase = time * 0.0016;
            var centerX = width / 2;
            var centerY = height * 0.5;
            var maxDist = Math.sqrt(centerX * centerX + centerY * centerY) || 1;
            var row;
            var col;
            context.clearRect(0, 0, width, height);
            for (row = -1; row <= Math.ceil(height / spacing) + 1; row += 1) {
                for (col = -1; col <= Math.ceil(width / spacing) + 1; col += 1) {
                    var x = col * spacing - offset;
                    var y = row * spacing + (col % 2 ? spacing * 0.08 : 0);
                    var pdx = x - centerX;
                    var pdy = y - centerY;
                    var norm = Math.sqrt(pdx * pdx + pdy * pdy) / maxDist;
                    var wave = prefersReducedMotion() ? 0 : (Math.sin(pulsePhase - norm * 6.0) * 0.5 + 0.5);
                    var strength = 0;
                    if (pointerActive) {
                        var dx = x - pointerX;
                        var dy = y - pointerY;
                        strength = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / hoverRadius);
                    }
                    var radius = baseRadius * (1 + wave * 0.34 + strength * 0.92);
                    var alpha = 0.16 + wave * 0.14 + strength * 0.5;
                    context.beginPath();
                    context.arc(x, y, radius, 0, Math.PI * 2);
                    context.fillStyle = 'rgba(18,18,18,' + alpha.toFixed(3) + ')';
                    context.fill();
                }
            }
        }

        function tick(time) {
            if (!activeField) {
                frame = 0;
                lastTime = 0;
                return;
            }
            var delta = lastTime ? Math.min(40, time - lastTime) : 0;
            lastTime = time;
            if (!prefersReducedMotion()) {
                offset = (offset + delta * 0.018) % (width < 680 ? 29 : 34);
            }
            draw(time);
            frame = window.requestAnimationFrame(tick);
        }

        function setActive(value) {
            value = Boolean(value);
            if (activeField === value) {
                return;
            }
            activeField = value;
            if (activeField) {
                resize();
                frame = window.requestAnimationFrame(tick);
            } else {
                window.cancelAnimationFrame(frame);
                frame = 0;
                lastTime = 0;
            }
        }

        scene.addEventListener('pointermove', function (event) {
            if (!activeField || (finePointer && !finePointer.matches)) {
                return;
            }
            var rect = scene.getBoundingClientRect();
            pointerX = event.clientX - rect.left;
            pointerY = event.clientY - rect.top;
            pointerActive = true;
            if (prefersReducedMotion()) {
                draw(lastTime || 0);
            }
        }, { passive: true });

        scene.addEventListener('pointerleave', function () {
            pointerActive = false;
            if (activeField && prefersReducedMotion()) {
                draw(lastTime || 0);
            }
        }, { passive: true });

        return { setActive: setActive, resize: resize };
    }

    function createGlitchController() {
        var classes = ['about-glitch-line', 'about-glitch-block', 'about-glitch-rgb'];
        var timer = 0;
        var effectTimer = 0;
        var activeGlitch = false;
        var lastEffect = -1;
        var activeCapture = null;

        function clearRealGlitchLayer() {
            Array.prototype.slice.call(document.querySelectorAll('.glitch-real-layer')).forEach(function (layer) {
                if (layer.parentNode) {
                    layer.parentNode.removeChild(layer);
                }
            });
        }

        function createRealGlitchLayer(kind) {
            var scene = scenes[3];
            var host = scene && scene.querySelector('.glitch-effects');
            if (!scene || !host) {
                return;
            }
            var randomSeed = 24891;
            var random = function () {
                randomSeed = (randomSeed * 1664525 + 1013904223) >>> 0;
                return randomSeed / 4294967296;
            };
            var layer = document.createElement('div');
            var sliceIndex;
            var sliceCount = 2;

            layer.className = 'glitch-real-layer glitch-real-layer--' + kind;
            layer.setAttribute('aria-hidden', 'true');
            for (sliceIndex = 0; sliceIndex < sliceCount; sliceIndex += 1) {
                var clone = scene.cloneNode(true);
                var nestedEffects = clone.querySelector('.glitch-effects');
                var x = (random() - 0.5) * (kind === 'line' ? 58 : 92);
                var y = (random() - 0.5) * (kind === 'line' ? 12 : 26);
                if (nestedEffects && nestedEffects.parentNode) {
                    nestedEffects.parentNode.removeChild(nestedEffects);
                }
                ['.about-home', '.about-progress', '.about-chapter-count', '.about-status'].forEach(function (selector) {
                    var ui = document.querySelector(selector);
                    if (ui) {
                        clone.appendChild(ui.cloneNode(true));
                    }
                });
                Array.prototype.slice.call(clone.querySelectorAll('[id]')).forEach(function (node) {
                    node.removeAttribute('id');
                });
                clone.classList.add('glitch-clone', 'glitch-page-clone');
                clone.classList.remove('is-entering');
                clone.removeAttribute('aria-labelledby');
                clone.style.setProperty('--glitch-x-a', x.toFixed(1) + 'px');
                clone.style.setProperty('--glitch-y-a', y.toFixed(1) + 'px');
                clone.style.setProperty('--glitch-x-b', (-x * 0.45).toFixed(1) + 'px');
                clone.style.setProperty('--glitch-y-b', (-y * 0.6).toFixed(1) + 'px');
                clone.style.setProperty('--glitch-x-c', (x * 0.6).toFixed(1) + 'px');
                clone.style.setProperty('--glitch-y-c', (y * 0.5).toFixed(1) + 'px');
                clone.style.animationDelay = (sliceIndex * 12) + 'ms';
                layer.appendChild(clone);
            }
            document.body.appendChild(layer);
        }

        function startFullPageGlitch(kind) {
            var magnitude = kind === 'line' ? 34 : 58;
            var direction = Math.random() < 0.5 ? -1 : 1;
            root.style.setProperty('--glitch-vt-x-a', (magnitude * direction) + 'px');
            root.style.setProperty('--glitch-vt-x-b', (-magnitude * 0.55 * direction) + 'px');
            var y = (Math.random() - 0.5) * (kind === 'line' ? 8 : 22);
            root.style.setProperty('--glitch-vt-y-a', y.toFixed(1) + 'px');
            root.style.setProperty('--glitch-vt-y-b', (-y).toFixed(1) + 'px');
            if (typeof document.startViewTransition === 'function') {
                try {
                    activeCapture = document.startViewTransition(function () {});
                    activeCapture.finished.catch(function () {}).then(function () {
                        activeCapture = null;
                    });
                    return;
                } catch (error) {
                    activeCapture = null;
                }
            }
            createRealGlitchLayer(kind);
        }

        function clearFullPageGlitch() {
            clearRealGlitchLayer();
            if (activeCapture && activeCapture.skipTransition) {
                try {
                    activeCapture.skipTransition();
                } catch (error) {}
            }
            activeCapture = null;
        }

        function clearEffectClasses() {
            classes.forEach(function (className) {
                body.classList.remove(className);
                root.classList.remove(className);
            });
        }

        function stop() {
            activeGlitch = false;
            window.clearTimeout(timer);
            window.clearTimeout(effectTimer);
            clearEffectClasses();
            clearFullPageGlitch();
        }

        function queue() {
            window.clearTimeout(timer);
            /* Bursts fire on a shorter, jittered cadence so chapter 04 reads as a
             * live, unstable feed rather than an occasional twitch. */
            var gap = 320 + Math.floor(Math.random() * 520);
            timer = window.setTimeout(function () {
                if (!activeGlitch || prefersReducedMotion() || active !== 3 || transitioning) {
                    return;
                }
                var effect = Math.floor(Math.random() * classes.length);
                if (effect === lastEffect) {
                    effect = (effect + 1) % classes.length;
                }
                lastEffect = effect;
                clearEffectClasses();
                clearFullPageGlitch();
                body.classList.add(classes[effect]);
                root.classList.add(classes[effect]);
                if (effect === 0) {
                    startFullPageGlitch('line');
                } else if (effect === 1) {
                    startFullPageGlitch('block');
                }
                var duration = effect === 0 ? 190 : (effect === 1 ? 235 : 210);
                effectTimer = window.setTimeout(function () {
                    clearEffectClasses();
                    clearFullPageGlitch();
                    if (activeGlitch) {
                        /* Occasionally chain a second burst back-to-back for a
                         * stutter, then fall back to the normal jittered gap. */
                        if (Math.random() < 0.34) {
                            window.clearTimeout(timer);
                            timer = window.setTimeout(function () {
                                if (activeGlitch) {
                                    queue();
                                }
                            }, 80 + Math.floor(Math.random() * 90));
                        } else {
                            queue();
                        }
                    }
                }, duration);
            }, gap);
        }

        function setActive(value) {
            value = Boolean(value) && !prefersReducedMotion();
            if (!value) {
                stop();
                return;
            }
            if (activeGlitch) {
                return;
            }
            activeGlitch = true;
            queue();
        }

        return { setActive: setActive };
    }

    function contentState(sceneIndex, phase, node, itemIndex, direction) {
        var entering = phase === 'enter';
        var sign = direction > 0 ? 1 : -1;
        if (sceneIndex === 0) {
            return entering ? { x: 0, y: 26, scale: 0.985, opacity: 0 } : { x: 0, y: -18 * sign, scale: 0.99, opacity: 0 };
        }
        if (sceneIndex === 1) {
            return entering ? { x: 30 * sign, y: itemIndex % 2 ? 12 : -12, scale: 0.965, opacity: 0 } : { x: -22 * sign, y: 0, scale: 0.98, opacity: 0 };
        }
        if (sceneIndex === 2) {
            return entering ? { x: (itemIndex % 2 ? -1 : 1) * 52 * sign, y: 0, scale: 0.985, opacity: 0 } : { x: (itemIndex % 2 ? 1 : -1) * 34 * sign, y: 0, scale: 0.99, opacity: 0 };
        }
        if (sceneIndex === 3) {
            if (node && node.classList.contains('window')) {
                return entering ? { x: 0, y: 0, scale: 0.9, opacity: 0 } : { x: 0, y: 0, scale: 0.96, opacity: 0 };
            }
            return entering ? { x: 0, y: 18 + itemIndex * 4, scale: 0.94, opacity: 0 } : { x: 0, y: 12, scale: 0.97, opacity: 0 };
        }
        return entering ? { x: 0, y: 22 * sign, scale: 0.97, opacity: 0 } : { x: 0, y: -16 * sign, scale: 0.985, opacity: 0 };
    }

    function sceneTiming(sceneIndex, phase) {
        var entering = phase === 'enter';
        var durations = entering ? [540, 620, 680, 420, 560] : [250, 220, 230, 190, 210];
        var staggers = entering ? [50, 64, 58, 90, 54] : [24, 20, 20, 18, 18];
        return {
            duration: durations[sceneIndex] || durations[0],
            stagger: staggers[sceneIndex] || staggers[0],
            easing: sceneEasing(sceneIndex, phase)
        };
    }

    function sceneEasing(sceneIndex, phase) {
        /* Chapter 04/05 keep their established motion language. */
        if (sceneIndex >= 3) {
            return phase === 'enter' ? EASE_OUT : EASE_IN_OUT;
        }
        return EASE_OUT;
    }

    function contentMotionDelay(sceneIndex, phase, itemIndex, timing) {
        var delay = itemIndex * timing.stagger;
        if (phase === 'enter' && sceneIndex === 2) {
            delay += 1010;
        }
        return delay;
    }

    function decorMotionTiming(sceneIndex, phase, node, itemIndex, timing) {
        var entering = phase === 'enter';
        var result = {
            duration: entering ? Math.max(440, timing.duration + 60) : Math.max(260, timing.duration),
            delay: entering ? 40 + itemIndex * 28 : itemIndex * 12,
            easing: timing.easing
        };
        if (entering && sceneIndex === 2) {
            result.duration = 620;
            if (node.classList.contains('construct-beam--black')) {
                result.delay = 40;
            } else if (node.classList.contains('construct-beam--red')) {
                result.delay = 180;
            } else if (node.classList.contains('construct-circle')) {
                result.delay = 340;
            } else {
                result.delay = 440;
            }
        } else if (entering && sceneIndex === 4 && node.classList.contains('pixel-sky__band')) {
            result.duration = 680;
            result.delay = (parseInt(node.getAttribute('data-band-order'), 10) || 0) * 58;
            result.easing = EASE_OUT;
        } else if (entering && sceneIndex === 4 && node.classList.contains('pixel-grid')) {
            result.duration = 320;
            result.delay = 250;
            result.easing = EASE_OUT;
        }
        return result;
    }

    function sceneMotionDuration(index, phase) {
        var timing = sceneTiming(index, phase);
        var contentEnd = 0;
        var decorEnd = 0;
        sceneContent(index).forEach(function (node, itemIndex) {
            contentEnd = Math.max(contentEnd, contentMotionDelay(index, phase, itemIndex, timing) + timing.duration);
        });
        sceneDecor(index).forEach(function (node, itemIndex) {
            var decorTiming = decorMotionTiming(index, phase, node, itemIndex, timing);
            decorEnd = Math.max(decorEnd, decorTiming.delay + decorTiming.duration);
        });
        return Math.max(contentEnd, decorEnd);
    }

    function sceneContent(index) {
        return scenes[index] ? Array.prototype.slice.call(scenes[index].querySelectorAll('.motion-in')) : [];
    }

    function sceneDecor(index) {
        return scenes[index] && decorSelectors[index] ? Array.prototype.slice.call(scenes[index].querySelectorAll(decorSelectors[index])).filter(function (node) {
            /* A content window is already on the content timeline. Running a
             * second decorative transform on it makes its entrance fight itself. */
            return !node.classList.contains('motion-in');
        }) : [];
    }

    /* Decorative layers need a spatial entrance too. A pure opacity fade makes
     * the artwork feel like it teleports in after the chapter wipe. Keep these
     * offsets small and theme-specific so the visual language changes with each
     * chapter without competing with the copy. */
    function decorState(sceneIndex, node, itemIndex, direction) {
        var sign = direction > 0 ? 1 : -1;
        if (sceneIndex === 0) {
            return { x: itemIndex % 2 ? -18 * sign : 18 * sign, y: 18, scale: 0.96, rotate: itemIndex ? -3 : 3, opacity: 0 };
        }
        if (sceneIndex === 1) {
            return { x: itemIndex % 2 ? -28 * sign : 28 * sign, y: itemIndex % 3 === 0 ? -14 : 14, scale: 0.9, rotate: itemIndex % 2 ? -5 : 5, opacity: 0 };
        }
        if (sceneIndex === 2) {
            if (itemIndex === 0) {
                return { x: -window.innerWidth * 0.18, y: -window.innerHeight * 1.24, scale: 0.98, rotate: -5, opacity: 0 };
            }
            if (itemIndex === 1) {
                return { x: -window.innerWidth * 1.22, y: window.innerHeight * 0.16, scale: 0.98, rotate: -6, opacity: 0 };
            }
            if (itemIndex === 2) {
                return { x: window.innerWidth * 1.16, y: -window.innerHeight * 0.18, scale: 0.9, rotate: 8, opacity: 0 };
            }
            return { x: 72 * sign, y: -28, scale: 0.98, rotate: -3, opacity: 0 };
        }
        if (sceneIndex === 3) {
            return { x: itemIndex % 2 ? 24 * sign : -24 * sign, y: itemIndex * 4, scale: 0.98, rotate: itemIndex % 2 ? -1 : 1, opacity: 0 };
        }
        if (node && node.classList.contains('pixel-sky__band')) {
            return {
                x: node.classList.contains('pixel-sky__band--violet') ? -window.innerWidth * 1.08 : window.innerWidth * 1.08,
                y: 0,
                scale: 1,
                rotate: 0,
                opacity: 1
            };
        }
        if (node && node.classList.contains('pixel-grid')) {
            return { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1, clipPath: 'inset(0 0 100% 0)' };
        }
        if (node && (node.classList.contains('pixel-vapor-mountains') || node.classList.contains('pixel-vapor-city'))) {
            return { x: 0, y: 24, scale: 1, rotate: 0, opacity: 0 };
        }
        return { x: itemIndex % 2 ? -18 * sign : 18 * sign, y: 14 * sign, scale: 0.96, rotate: 0, opacity: 0 };
    }

    function transformFromDecorState(base, state) {
        var transform = transformFromState(base, state);
        if (state.rotate) {
            transform = 'rotate(' + state.rotate + 'deg) ' + transform;
        }
        return transform;
    }

    function prepareSceneEnter(index, direction) {
        if (scenes[index]) {
            scenes[index].classList.add('is-entering');
        }
        sceneContent(index).forEach(function (node, itemIndex) {
            var state = contentState(index, 'enter', node, itemIndex, direction);
            rememberNode(node);
            node.style.opacity = String(state.opacity);
            node.style.transform = transformFromState(getBaseTransform(node), state);
            node.style.willChange = state.clipPath ? 'transform, opacity, clip-path' : 'transform, opacity';
        });
        sceneDecor(index).forEach(function (node, itemIndex) {
            var state = decorState(index, node, itemIndex, direction);
            rememberNode(node);
            node.style.opacity = String(state.opacity);
            node.style.transform = transformFromDecorState(getBaseTransform(node), state);
            if (state.clipPath) {
                node.style.clipPath = state.clipPath;
            }
            node.style.willChange = 'transform, opacity';
        });
    }

    function playSceneMotion(index, phase, direction) {
        var timing = sceneTiming(index, phase);
        var content = sceneContent(index);
        var decor = sceneDecor(index);
        var entering = phase === 'enter';
        content.forEach(function (node, itemIndex) {
            var base = getBaseTransform(node);
            var baseOpacity = getBaseOpacity(node);
            var displaced = contentState(index, phase, node, itemIndex, direction);
            var from = entering ? {
                transform: transformFromState(base, displaced),
                opacity: displaced.opacity
            } : {
                transform: base || 'none',
                opacity: baseOpacity
            };
            var to = entering ? {
                transform: base || 'none',
                opacity: baseOpacity
            } : {
                transform: transformFromState(base, displaced),
                opacity: displaced.opacity
            };
            var duration = entering && index === 3 && node.classList.contains('window') ? 360 : timing.duration;
            animateNode(node, [from, to], duration, contentMotionDelay(index, phase, itemIndex, timing), timing.easing);
        });
        decor.forEach(function (node, itemIndex) {
            var baseOpacity = getBaseOpacity(node);
            var displaced = decorState(index, node, itemIndex, direction);
            var base = getBaseTransform(node);
            var decorTiming = decorMotionTiming(index, phase, node, itemIndex, timing);
            var displacedFrame = { transform: transformFromDecorState(base, displaced), opacity: displaced.opacity };
            var restingFrame = { transform: base || 'none', opacity: baseOpacity };
            if (displaced.clipPath) {
                displacedFrame.clipPath = displaced.clipPath;
                restingFrame.clipPath = 'inset(0 0 0 0)';
            }
            animateNode(node, entering ? [displacedFrame, restingFrame] : [restingFrame, displacedFrame], decorTiming.duration, decorTiming.delay, decorTiming.easing);
        });
        return sceneMotionDuration(index, phase);
    }

    function createOverlay(modifier) {
        var overlay = document.createElement('div');
        overlay.className = 'about-transition about-transition--' + modifier + ' is-visible';
        overlay.setAttribute('aria-hidden', 'true');
        document.body.appendChild(overlay);
        return overlay;
    }

    function makeFreshWipe(direction) {
        var overlay = createOverlay('fresh');
        var backdrop = document.createElement('i');
        var flood = document.createElement('i');
        var word = document.createElement('div');
        var lemonOutline = document.createElement('div');
        var lemonFill = document.createElement('div');
        var glyphs = [];
        var letters = 'Lemonno'.split('');
        var centerIndex = Math.floor(letters.length / 2);
        var svgNamespace = 'http://www.w3.org/2000/svg';
        var lemonPath = 'M43 119C19 102 15 70 31 45C48 19 81 10 112 17C139 23 159 39 178 61C195 82 195 111 174 128C151 147 117 143 87 137C68 133 54 128 43 119Z';
        var leafPath = 'M36 44C23 34 18 22 22 8C38 10 50 18 58 32C52 37 45 41 36 44Z';

        overlay.setAttribute('data-about-intro', '');
        overlay.setAttribute('data-intro-phase', 'idle');
        backdrop.className = 'about-fresh-intro__backdrop';
        flood.className = 'about-fresh-intro__flood';
        word.className = 'about-fresh-intro__word';
        lemonOutline.className = 'about-fresh-intro__lemon about-fresh-intro__lemon--outline';
        lemonFill.className = 'about-fresh-intro__lemon about-fresh-intro__lemon--fill';

        [lemonOutline, lemonFill].forEach(function (lemon) {
            var svg = document.createElementNS(svgNamespace, 'svg');
            var fruit = document.createElementNS(svgNamespace, 'path');
            var leaf = document.createElementNS(svgNamespace, 'path');
            svg.setAttribute('viewBox', '0 0 210 150');
            svg.setAttribute('aria-hidden', 'true');
            fruit.setAttribute('d', lemonPath);
            fruit.setAttribute('class', 'about-fresh-intro__lemon-fruit');
            leaf.setAttribute('d', leafPath);
            leaf.setAttribute('class', 'about-fresh-intro__lemon-leaf');
            svg.appendChild(fruit);
            svg.appendChild(leaf);
            lemon.appendChild(svg);
        });

        letters.forEach(function (letter, index) {
            var glyph = document.createElement('span');
            var outline = document.createElement('span');
            var fill = document.createElement('span');
            var group = index < centerIndex ? 'left' : (index > centerIndex ? 'right' : 'center');
            var depth = Math.abs(index - centerIndex);
            glyph.className = 'about-fresh-intro__glyph';
            glyph.setAttribute('data-intro-letter', '');
            glyph.setAttribute('data-intro-group', group);
            glyph.setAttribute('data-intro-depth', String(depth));
            outline.className = 'about-fresh-intro__outline';
            fill.className = 'about-fresh-intro__fill';
            outline.textContent = letter;
            fill.textContent = letter;
            glyph.appendChild(outline);
            glyph.appendChild(fill);
            word.appendChild(glyph);
            glyphs.push({ node: glyph, outline: outline, fill: fill, group: group, index: index, depth: depth });
        });

        overlay.appendChild(backdrop);
        overlay.appendChild(flood);
        overlay.appendChild(lemonFill);
        overlay.appendChild(lemonOutline);
        overlay.appendChild(word);

        function markPhase(phase, delay, token) {
            schedule(function () {
                overlay.setAttribute('data-intro-phase', phase);
            }, delay, token);
        }

        return {
            overlay: overlay,
            coverDuration: 240,
            revealDuration: 2500,
            maxDelay: 0,
            revealMaxDelay: 0,
            sceneMotionDelay: 1540,
            uiMotionDelay: 1540,
            lockNavigation: true,
            primeCovered: function () {
                backdrop.style.opacity = '1';
            },
            cover: function () {
                animatePiece(backdrop, [{ opacity: 0 }, { opacity: 1 }], 240, 0, EASE_OUT);
            },
            reveal: function () {
                var token = transitionToken;
                var viewportWidth = window.innerWidth || document.documentElement.clientWidth;
                var viewportHeight = window.innerHeight || document.documentElement.clientHeight;
                var wordBounds = word.getBoundingClientRect();
                var fontSize = parseFloat(window.getComputedStyle(word).fontSize) || 96;
                var flightSpeed = clamp(viewportWidth / 500, 2.2, 3.7);
                var letterGap = clamp(fontSize * 0.035, 8, 18);
                var assemblyEnd = 0;

                overlay.setAttribute('data-intro-phase', 'flight');
                var centerGlyph = glyphs[centerIndex];
                animatePiece(centerGlyph.node, [
                    { opacity: 0, transform: 'translate3d(0, 0, 0) scale(.72)' },
                    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1.12)', offset: 0.7 },
                    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
                ], 220, 0, EASE_OUT);
                assemblyEnd = 220;

                ['left', 'right'].forEach(function (group) {
                    var delay = 40;
                    glyphs.filter(function (item) {
                        return item.group === group;
                    }).sort(function (a, b) {
                        return a.depth - b.depth;
                    }).forEach(function (item) {
                        var bounds = item.node.getBoundingClientRect();
                        var fromX = group === 'left' ?
                            -(bounds.right + viewportWidth * 0.08) :
                            viewportWidth - bounds.left + viewportWidth * 0.08;
                        var duration = Math.round(clamp(Math.abs(fromX) / flightSpeed, 220, 340));
                        var actualSpeed = Math.abs(fromX) / duration;
                        var overshoot = Math.min(14, Math.max(6, bounds.width * 0.07)) * (group === 'left' ? 1 : -1);

                        animatePiece(item.node, [
                            { opacity: 0, transform: 'translate3d(' + fromX.toFixed(2) + 'px, 0, 0) scale(.94)' },
                            { opacity: 1, transform: 'translate3d(' + (fromX * 0.88).toFixed(2) + 'px, 0, 0) scale(.97)', offset: 0.12 },
                            { opacity: 1, transform: 'translate3d(' + overshoot.toFixed(2) + 'px, 0, 0) scale(1.04)', offset: 0.85 },
                            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
                        ], duration, delay, EASE_OUT);

                        assemblyEnd = Math.max(assemblyEnd, delay + duration);
                        delay += Math.round(clamp((bounds.width + letterGap) / Math.max(0.1, actualSpeed), 28, 62));
                    });
                });

                var gatherDelay = assemblyEnd + 40;
                var outlineDelay = gatherDelay + 310;
                var fillDelay = outlineDelay + 430;
                var expandDelay = fillDelay + 260;
                var lemonBounds = lemonFill.getBoundingClientRect();
                var lemonCoverScale = clamp(Math.max(
                    viewportWidth / Math.max(1, lemonBounds.width),
                    viewportHeight / Math.max(1, lemonBounds.height)
                ) * 2.1, 5, 15);

                glyphs.forEach(function (item) {
                    var gatherX = (centerIndex - item.index) * fontSize * 0.16;
                    animatePiece(item.node, [
                        { transform: 'translate3d(0, 0, 0) scale(1)' },
                        { transform: 'translate3d(' + gatherX.toFixed(2) + 'px, 0, 0) scale(.96)' }
                    ], 720, gatherDelay, EASE_IN_OUT);
                    animatePiece(item.outline, [{ opacity: 1 }, { opacity: 0.48 }, { opacity: 0 }], 720, gatherDelay, EASE_IN_OUT);
                    animatePiece(item.fill, [{ opacity: 0 }, { opacity: 0.9 }, { opacity: 0 }], 720, gatherDelay, EASE_IN_OUT);
                });

                animatePiece(word, [
                    { transform: 'translate3d(-50%, -50%, 0) scale(1)' },
                    { transform: 'translate3d(-50%, -50%, 0) scale(1.22)', offset: 0.3 },
                    { transform: 'translate3d(-50%, -50%, 0) scale3d(.47, 1.18, 1)', offset: 0.82 },
                    { opacity: 0, transform: 'translate3d(-50%, -50%, 0) scale3d(.34, 1.08, 1)' }
                ], 760, gatherDelay, EASE_IN_OUT);
                animatePiece(lemonOutline, [
                    { opacity: 0, transform: 'translate3d(-50%, -50%, 0) scale(.72) rotate(-5deg)' },
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1.04) rotate(1deg)', offset: 0.72 },
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1) rotate(0)' }
                ], 560, outlineDelay, EASE_IN_OUT);
                animatePiece(lemonFill, [
                    { opacity: 0, transform: 'translate3d(-50%, -50%, 0) scale(.94)' },
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1)' }
                ], 300, fillDelay, EASE_OUT);
                animatePiece(lemonOutline, [
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1)' },
                    { opacity: 0, transform: 'translate3d(-50%, -50%, 0) scale(1.08)' }
                ], 280, expandDelay, EASE_OUT);
                animatePiece(lemonFill, [
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1)' },
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(' + lemonCoverScale.toFixed(3) + ')' }
                ], 620, expandDelay, EASE_IN_OUT);
                animatePiece(flood, [
                    { opacity: 0, transform: 'translate3d(-50%, -50%, 0) scale(.4)' },
                    { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1.15)' }
                ], 520, expandDelay + 220, EASE_OUT);
                animatePiece(overlay, [{ opacity: 1 }, { opacity: 0 }], 260, expandDelay + 680, EASE_OUT);

                markPhase('assembled', assemblyEnd, token);
                markPhase('gather', gatherDelay, token);
                markPhase('outline', outlineDelay, token);
                markPhase('fill', fillDelay, token);
                markPhase('expand', expandDelay, token);
                markPhase('scene-enter', 1540, token);
            }
        };
    }

    function makeDotsWipe(direction) {
        var overlay = createOverlay('dots');
        var pieces = [];
        var columns = window.innerWidth < 680 ? 7 : 11;
        var rows = window.innerWidth < 680 ? 11 : 7;
        var cellWidth = window.innerWidth / columns;
        var cellHeight = window.innerHeight / rows;
        var diameter = Math.ceil(Math.sqrt(cellWidth * cellWidth + cellHeight * cellHeight) * 1.2);
        var originX = window.innerWidth / 2;
        var originY = window.innerHeight + cellHeight * 0.35;
        var maxDistance = Math.sqrt(originX * originX + originY * originY);
        var maxDelay = 0;
        var row;
        var col;
        for (row = 0; row < rows; row += 1) {
            for (col = 0; col < columns; col += 1) {
                var dot = document.createElement('i');
                var centerX = col * cellWidth + cellWidth / 2;
                var centerY = row * cellHeight + cellHeight / 2;
                var distance = Math.sqrt(Math.pow(centerX - originX, 2) + Math.pow(centerY - originY, 2));
                var delay = Math.round(distance / maxDistance * 360);
                dot.className = 'about-transition__piece';
                dot.style.width = diameter + 'px';
                dot.style.height = diameter + 'px';
                dot.style.left = (col * cellWidth + cellWidth / 2 - diameter / 2) + 'px';
                dot.style.top = (row * cellHeight + cellHeight / 2 - diameter / 2) + 'px';
                dot.style.borderRadius = '50%';
                dot.style.background = '#f4edd8';
                dot.style.transform = 'scale(.08)';
                dot.style.opacity = '0';
                overlay.appendChild(dot);
                pieces.push({ node: dot, delay: delay });
                maxDelay = Math.max(maxDelay, delay);
            }
        }
        return {
            overlay: overlay,
            coverDuration: 760,
            revealDuration: 260,
            maxDelay: maxDelay,
            revealMaxDelay: 0,
            primeCovered: function () {
                overlay.style.opacity = '1';
                pieces.forEach(function (item) {
                    item.node.style.transform = 'scale(1.18)';
                    item.node.style.opacity = '1';
                });
            },
            cover: function () {
                pieces.forEach(function (item) {
                    animatePiece(item.node, [
                        { transform: 'scale(.08)', opacity: 0 },
                        { transform: 'scale(.18)', opacity: 1, offset: 0.2 },
                        { transform: 'scale(1.18)', opacity: 1 }
                    ], 760, item.delay, WIPE_EASE);
                });
            },
            reveal: function () {
                animatePiece(overlay, [{ opacity: 1 }, { opacity: 0 }], 260, 0, WIPE_EASE);
            }
        };
    }

    function makeConstructWipe(direction) {
        var overlay = createOverlay('construct');
        var pieces = [];
        var dominant = document.createElement('i');
        dominant.className = 'about-transition__piece';
        dominant.style.inset = '-14%';
        dominant.style.background = '#e9dcc4';
        dominant.style.clipPath = 'polygon(0 0, 74% 0, 60% 100%, 0 100%)';
        dominant.style.transform = 'translate3d(-78%, 78%, 0) rotate(-6deg)';
        overlay.appendChild(dominant);
        pieces.push({
            node: dominant,
            from: 'translate3d(-78%, 78%, 0) rotate(-6deg)',
            covered: 'translate3d(0, 0, 0) rotate(0deg)',
            delay: 0
        });

        var secondary = document.createElement('i');
        secondary.className = 'about-transition__piece';
        secondary.style.inset = '-14%';
        secondary.style.background = '#e9dcc4';
        secondary.style.clipPath = 'polygon(68% 0, 100% 0, 100% 100%, 54% 100%)';
        secondary.style.transform = 'translate3d(78%, -78%, 0) rotate(5deg)';
        overlay.appendChild(secondary);
        pieces.push({
            node: secondary,
            from: 'translate3d(78%, -78%, 0) rotate(5deg)',
            covered: 'translate3d(0, 0, 0) rotate(0deg)',
            delay: 110
        });

        return {
            overlay: overlay,
            coverDuration: 700,
            revealDuration: 180,
            maxDelay: 110,
            revealMaxDelay: 0,
            primeCovered: function () {
                overlay.style.opacity = '1';
                pieces.forEach(function (item) {
                    item.node.style.transform = item.covered;
                });
            },
            cover: function () {
                pieces.forEach(function (item) {
                    animatePiece(item.node, [{ transform: item.from }, { transform: item.covered }], 700, item.delay, WIPE_EASE);
                });
            },
            reveal: function () {
                animatePiece(overlay, [{ opacity: 1 }, { opacity: 0 }], 180, 0, WIPE_EASE);
            }
        };
    }

    function createErrorWindow(index, primary) {
        var labels = ['signal_fault.exe', 'memory_notice.dll', 'profile_sync.sys', 'window_error.log'];
        var message = '阿卡柠檬偷走了重要的东西。';
        var errorWindow = document.createElement('div');
        var bar = document.createElement('div');
        var title = document.createElement('span');
        var close = document.createElement('span');
        var windowBody = document.createElement('div');
        var icon = document.createElement('span');
        var copy = document.createElement('p');

        errorWindow.className = 'about-error-window' + (primary ? ' is-primary' : '');
        bar.className = 'about-error-window__bar';
        title.textContent = primary ? 'PERSONAL_SIGNAL.EXE' : labels[index % labels.length];
        close.className = 'about-error-window__close';
        close.textContent = '×';
        windowBody.className = 'about-error-window__body';
        icon.className = 'about-error-window__icon';
        icon.textContent = '×';
        copy.className = 'about-error-window__copy';
        copy.textContent = message;

        bar.appendChild(title);
        bar.appendChild(close);
        windowBody.appendChild(icon);
        windowBody.appendChild(copy);
        errorWindow.appendChild(bar);
        errorWindow.appendChild(windowBody);
        return errorWindow;
    }

    function makeGlitchWipe(direction) {
        var overlay = createOverlay('glitch');
        var backdrop = document.createElement('i');
        var stripes = document.createElement('span');
        var windows = [];
        var compact = window.innerWidth < 680;
        var wide = window.innerWidth >= 1600;
        var gridColumns = compact ? 5 : (wide ? 20 : 18);
        var gridRows = compact ? 8 : (wide ? 13 : 12);
        var countWindows = gridColumns * gridRows + 1;
        var cellWidth = window.innerWidth / gridColumns;
        var cellHeight = window.innerHeight / gridRows;
        var popupStagger = 3;
        var popupFirstDelay = 280;
        var popupDuration = 180;
        var popupLastStart = popupFirstDelay + Math.max(0, countWindows - 2) * popupStagger;
        var randomSeed = 19427;
        var random = function () {
            randomSeed = (randomSeed * 1664525 + 1013904223) >>> 0;
            return randomSeed / 4294967296;
        };
        var cells = [];
        var primary = createErrorWindow(0, true);
        var primaryRest = 'translate3d(-50%, -50%, 0) scale(1)';
        var stripeIndex;
        var index;
        var row;
        var col;

        for (row = 0; row < gridRows; row += 1) {
            for (col = 0; col < gridColumns; col += 1) {
                cells.push({ column: col, row: row });
            }
        }
        for (index = cells.length - 1; index > 0; index -= 1) {
            var swapIndex = Math.floor(random() * (index + 1));
            var swap = cells[index];
            cells[index] = cells[swapIndex];
            cells[swapIndex] = swap;
        }

        backdrop.className = 'about-error-backdrop';
        overlay.appendChild(backdrop);
        primary.style.left = '50%';
        primary.style.top = '48%';
        primary.style.zIndex = '1';
        primary.style.transform = 'translate3d(-50%, -43%, 0) scale(.95)';
        overlay.appendChild(primary);
        windows.push({ node: primary, delay: 0, rest: primaryRest, primary: true });

        for (index = 1; index < countWindows; index += 1) {
            var errorWindow = createErrorWindow(index, false);
            var cell = cells[index - 1];
            var progress = (index - 1) / Math.max(1, countWindows - 2);
            var widthScale = 1.05 + progress * 0.75 + random() * 0.32;
            var heightScale = 1.05 + progress * 0.65 + random() * 0.32;
            var popupWidth = cellWidth * widthScale;
            var popupHeight = cellHeight * heightScale;
            var jitterX = (random() - 0.5) * cellWidth * 0.64;
            var jitterY = (random() - 0.5) * cellHeight * 0.64;
            var centerX = cell.column * cellWidth + cellWidth / 2 + jitterX;
            var centerY = cell.row * cellHeight + cellHeight / 2 + jitterY;
            var rotation = -8 + random() * 16;
            var startScale = 0.9 + progress * 0.04 + random() * 0.02;
            var restTransform = 'translate3d(0, 0, 0) rotate(' + rotation + 'deg) scale(1)';
            var startTransform = 'translate3d(0, 1.2rem, 0) rotate(' + rotation + 'deg) scale(' + startScale.toFixed(3) + ')';
            errorWindow.classList.add('is-tile');
            errorWindow.style.left = (centerX - popupWidth / 2) + 'px';
            errorWindow.style.top = (centerY - popupHeight / 2) + 'px';
            errorWindow.style.width = popupWidth + 'px';
            errorWindow.style.height = popupHeight + 'px';
            errorWindow.style.zIndex = String(index + 1);
            errorWindow.style.transform = startTransform;
            overlay.appendChild(errorWindow);
            windows.push({ node: errorWindow, delay: popupFirstDelay + (index - 1) * popupStagger, start: startTransform, rest: restTransform, primary: false });
        }

        stripes.className = 'about-error-stripes';
        for (stripeIndex = 0; stripeIndex < 6; stripeIndex += 1) {
            stripes.appendChild(document.createElement('i'));
        }
        overlay.appendChild(stripes);

        return {
            overlay: overlay,
            coverDuration: popupDuration,
            revealDuration: 260,
            maxDelay: popupLastStart,
            revealMaxDelay: 0,
            primeCovered: function () {
                overlay.style.opacity = '1';
                backdrop.style.opacity = '0';
                windows.forEach(function (item) {
                    item.node.style.opacity = '1';
                    item.node.style.transform = item.rest;
                });
            },
            persistBackground: function () {
                var wall = document.querySelector('.glitch-popup-wall');
                if (!wall) {
                    return;
                }
                wall.textContent = '';
                windows.forEach(function (item, itemIndex) {
                    var clone = item.node.cloneNode(true);
                    clone.classList.add('is-persistent');
                    clone.style.opacity = '0.88';
                    clone.style.transform = item.rest;
                    clone.style.zIndex = item.primary ? '1' : String(2 + itemIndex);
                    wall.appendChild(clone);
                });
                wall.classList.add('is-ready');
            },
            cover: function () {
                animatePiece(primary, [
                    { opacity: 0, transform: 'translate3d(-50%, -43%, 0) scale(.95)' },
                    { opacity: 1, transform: primaryRest }
                ], 240, 0, EASE_OUT);
                animatePiece(primary, [
                    { transform: primaryRest, filter: 'none', clipPath: 'inset(0)' },
                    { transform: 'translate3d(calc(-50% + 7px), -50%, 0) scale(1)', filter: 'drop-shadow(7px 0 #ff3ca6) drop-shadow(-7px 0 #67f6ff)', clipPath: 'inset(8% 0 58% 0)' },
                    { transform: 'translate3d(calc(-50% - 5px), -50%, 0) scale(1)', filter: 'drop-shadow(-5px 0 #ff3ca6) drop-shadow(5px 0 #67f6ff)', clipPath: 'inset(54% 0 10% 0)' },
                    { transform: primaryRest, filter: 'none', clipPath: 'inset(0)' }
                ], 160, 210, 'steps(3, end)');
                Array.prototype.slice.call(stripes.children).forEach(function (stripe, stripeOrder) {
                    var side = stripeOrder % 2 ? -1 : 1;
                    animatePiece(stripe, [
                        { opacity: 0, transform: 'translate3d(' + (side * 18) + '%, 0, 0) scaleX(.72)' },
                        { opacity: 0.86, transform: 'translate3d(' + (-side * 6) + '%, 0, 0) scaleX(1.04)' },
                        { opacity: 0, transform: 'translate3d(0, 0, 0) scaleX(.9)' }
                    ], 140, 230 + stripeOrder * 12, 'steps(2, end)');
                });
                windows.slice(1).forEach(function (item) {
                    animatePiece(item.node, [
                        { opacity: 0, transform: item.start },
                        { opacity: 1, transform: item.rest }
                    ], popupDuration, item.delay, EASE_OUT);
                });
            },
            reveal: function () {
                animatePiece(overlay, [
                    { opacity: 1, filter: 'none' },
                    { opacity: 0.72, filter: 'drop-shadow(6px 0 #ff3ca6) drop-shadow(-6px 0 #67f6ff)', offset: 0.38 },
                    { opacity: 0, filter: 'none' }
                ], 210, 0, 'steps(3, end)');
            }
        };
    }

    function makePixelWipe(direction) {
        var overlay = createOverlay('pixel');
        var blurVeil = document.createElement('i');
        blurVeil.className = 'about-transition__piece about-transition__pixel-blur';
        blurVeil.style.opacity = '0';
        overlay.appendChild(blurVeil);
        return {
            overlay: overlay,
            coverDuration: 560,
            revealDuration: 1050,
            maxDelay: 0,
            revealMaxDelay: 0,
            sceneMotionDelay: 180,
            primeCovered: function () {
                blurVeil.style.opacity = '1';
            },
            cover: function () {
                animatePiece(blurVeil, [
                    { opacity: 0, backdropFilter: 'blur(0px) saturate(1) contrast(1)' },
                    { opacity: 1, backdropFilter: 'blur(22px) saturate(.82) contrast(.9)' }
                ], 560, 0, 'linear');
            },
            reveal: function () {
                animatePiece(blurVeil, [
                    { opacity: 1, backdropFilter: 'blur(22px) saturate(.82) contrast(.9)' },
                    { opacity: 0.68, backdropFilter: 'blur(12px) saturate(.92) contrast(.95)', offset: 0.46 },
                    { opacity: 0, backdropFilter: 'blur(0px) saturate(1) contrast(1)' }
                ], 1050, 0, 'linear');
            }
        };
    }

    function createWipe(target, direction) {
        if (target === 0) {
            return makeFreshWipe(direction);
        }
        if (target === 1) {
            return makeDotsWipe(direction);
        }
        if (target === 2) {
            return makeConstructWipe(direction);
        }
        if (target === 3) {
            return makeGlitchWipe(direction);
        }
        return makePixelWipe(direction);
    }

    function playUiEntrance() {
        var nodes = [
            document.querySelector('.about-home'),
            document.querySelector('.about-progress'),
            document.querySelector('.about-chapter-count')
        ];
        nodes.forEach(function (node, index) {
            if (!node) {
                return;
            }
            var base = getBaseTransform(node);
            var from = transformFromState(base, { x: index === 1 ? 16 : 0, y: index === 1 ? 0 : -12, scale: 0.97 });
            animateNode(node, [
                { transform: from, opacity: 0 },
                { transform: base || 'none', opacity: getBaseOpacity(node) }
            ], 430, 140 + index * 55, EASE_OUT);
        });
    }

    function beginTransition(from, to) {
        var direction = to > from ? 1 : -1;
        var token = transitionToken;
        var wipe = createWipe(to, direction);
        navigationLocked = !!wipe.lockNavigation;
        var exitLead = 72;
        var coverTotal = exitLead + wipe.coverDuration + wipe.maxDelay + 20;
        var revealTail = typeof wipe.revealMaxDelay === 'number' ? wipe.revealMaxDelay : wipe.maxDelay;
        var sceneMotionDelay = typeof wipe.sceneMotionDelay === 'number' ? wipe.sceneMotionDelay : wipe.revealDuration + revealTail + 24;

        body.classList.add('is-transitioning');
        if (glitchController) {
            glitchController.setActive(false);
        }
        playSceneMotion(from, 'exit', direction);
        schedule(function () {
            wipe.cover();
        }, exitLead, token);
        schedule(function () {
            prepareSceneEnter(to, direction);
            commitScene(to, true);
            if (to === 3 && wipe.persistBackground) {
                wipe.persistBackground();
            }
            nextFrame(function () {
                if (token !== transitionToken) {
                    return;
                }
                wipe.reveal();
                schedule(function () {
                    if (scenes[to]) {
                        scenes[to].classList.remove('is-entering');
                    }
                    playSceneMotion(to, 'enter', direction);
                }, sceneMotionDelay, token);
            });
        }, coverTotal, token);
        schedule(function () {
            finishTransition(token);
        }, coverTotal + Math.max(Math.max(wipe.revealDuration + revealTail, sceneMotionDelay + sceneMotionDuration(to, 'enter')) + 220, 1240) + 50, token);
    }

    function beginQuietTransition(from, to) {
        var token = transitionToken;
        var direction = to > from ? 1 : -1;
        var fromScene = scenes[from];
        var toScene = scenes[to];
        body.classList.add('is-transitioning');
        animateNode(fromScene, [{ opacity: 1 }, { opacity: 0 }], 120, 0, sceneEasing(from, 'exit'));
        schedule(function () {
            prepareSceneEnter(to, direction);
            commitScene(to, true);
            revealPreparedScene(to);
            toScene.style.opacity = '0';
            rememberNode(toScene);
            animateNode(toScene, [{ opacity: 0 }, { opacity: 1 }], 180, 0, sceneEasing(to, 'enter'));
        }, 110, token);
        schedule(function () {
            finishTransition(token);
        }, 310, token);
    }

    function finishTransition(token) {
        if (token !== transitionToken) {
            return;
        }
        clearTransitionTimers();
        cancelAnimations();
        removeTransitionOverlays();
        scenes.forEach(function (scene) {
            scene.classList.remove('is-entering');
        });
        clearAnimatedNodeStyles();
        body.classList.remove('is-transitioning');
        transitioning = false;
        transitionTarget = null;
        navigationLocked = false;
        if (glitchController) {
            glitchController.setActive(active === 3);
        }
        wheelLocked = true;
        window.clearTimeout(unlockTimer);
        unlockTimer = window.setTimeout(function () {
            wheelLocked = false;
        }, 110);

        var queued = pendingRequest;
        pendingRequest = null;
        if (queued && queued.target !== active) {
            window.setTimeout(function () {
                navigate(queued.target, { source: queued.source || 'queued' });
            }, 56);
        }
    }

    function cancelTransitionAtTarget() {
        var target = transitionTarget === null ? active : transitionTarget;
        transitionToken += 1;
        clearTransitionTimers();
        cancelAnimations();
        removeTransitionOverlays();
        clearAnimatedNodeStyles();
        scenes.forEach(function (scene) {
            scene.classList.remove('is-entering');
        });
        body.classList.remove('is-transitioning');
        transitioning = false;
        transitionTarget = null;
        navigationLocked = false;
        pendingRequest = null;
        commitScene(target, true);
        if (glitchController) {
            glitchController.setActive(target === 3);
        }
    }

    function navigate(target, options) {
        options = options || {};
        target = clamp(target, 0, count - 1);
        if (navigationLocked) {
            return;
        }
        if (transitioning) {
            pendingRequest = target === transitionTarget ? null : { target: target, source: options.source };
            return;
        }
        if (target === active) {
            return;
        }
        var from = active;
        transitioning = true;
        transitionTarget = target;
        wheelAmount = 0;
        transitionToken += 1;
        if (glitchController) {
            glitchController.setActive(false);
        }
        if (prefersReducedMotion() || options.source === 'keyboard' || options.instant) {
            beginQuietTransition(from, target);
        } else {
            beginTransition(from, target);
        }
    }

    function requestStep(direction, source) {
        var base = transitioning && transitionTarget !== null ? transitionTarget : active;
        navigate(clamp(base + direction, 0, count - 1), { source: source });
    }

    function handleWheel(event) {
        if (!root.classList.contains('about-enhanced') || event.ctrlKey || event.metaKey) {
            return;
        }
        event.preventDefault();
        // Ignore wheel/touchpad inertia while a scene transition is running.
        // Otherwise the tail of one gesture can be queued as the next chapter
        // and advance the story again as soon as the current transition ends.
        if (wheelLocked || transitioning) {
            wheelAmount = 0;
            window.clearTimeout(wheelResetTimer);
            return;
        }
        var delta = event.deltaY;
        if (event.deltaMode === 1) {
            delta *= 16;
        } else if (event.deltaMode === 2) {
            delta *= window.innerHeight;
        }
        if (!isFinite(delta) || delta === 0) {
            return;
        }
        wheelAmount += delta;
        window.clearTimeout(wheelResetTimer);
        wheelResetTimer = window.setTimeout(function () {
            wheelAmount = 0;
        }, 170);
        if (Math.abs(wheelAmount) >= 42) {
            var direction = wheelAmount > 0 ? 1 : -1;
            wheelAmount = 0;
            requestStep(direction, 'wheel');
        }
    }

    function handleTouchStart(event) {
        if (!root.classList.contains('about-enhanced') || !event.touches || event.touches.length !== 1) {
            return;
        }
        var point = event.touches[0];
        touchStart = { x: point.clientX, y: point.clientY, time: Date.now() };
    }

    function handleTouchMove(event) {
        if (root.classList.contains('about-enhanced') && event.cancelable) {
            event.preventDefault();
        }
    }

    function handleTouchEnd(event) {
        if (!touchStart || !event.changedTouches || !event.changedTouches.length) {
            touchStart = null;
            return;
        }
        var point = event.changedTouches[0];
        var dy = point.clientY - touchStart.y;
        var dx = point.clientX - touchStart.x;
        var elapsed = Math.max(1, Date.now() - touchStart.time);
        touchStart = null;
        if (wheelLocked || Math.abs(dy) < 42 || Math.abs(dy) < Math.abs(dx) * 1.12) {
            return;
        }
        if (Math.abs(dy) / elapsed < 0.08 && Math.abs(dy) < 72) {
            return;
        }
        requestStep(dy < 0 ? 1 : -1, 'touch');
    }

    function handleKeydown(event) {
        var target = event.target;
        if (target && target.closest && target.closest('a, button, input, textarea, select, [contenteditable="true"]')) {
            return;
        }
        var next = null;
        if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
            next = active + 1;
        } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
            next = active - 1;
        } else if (event.key === 'Home') {
            next = 0;
        } else if (event.key === 'End') {
            next = count - 1;
        }
        if (next === null) {
            return;
        }
        event.preventDefault();
        navigate(next, { source: 'keyboard' });
    }

    function runInitialEntrance(index) {
        var token = transitionToken;
        var direction = 1;
        prepareSceneEnter(index, direction);
        if (prefersReducedMotion()) {
            scenes[index].style.opacity = '0';
            rememberNode(scenes[index]);
            root.classList.add('about-ready');
            nextFrame(function () {
                revealPreparedScene(index);
                animateNode(scenes[index], [{ opacity: 0 }, { opacity: 1 }], 220, 0, EASE_OUT);
            });
            schedule(function () {
                finishTransition(token);
            }, 270, token);
            return;
        }

        var wipe = createWipe(index, direction);
        navigationLocked = !!wipe.lockNavigation;
        var revealTail = typeof wipe.revealMaxDelay === 'number' ? wipe.revealMaxDelay : wipe.maxDelay;
        var sceneMotionDelay = typeof wipe.sceneMotionDelay === 'number' ? wipe.sceneMotionDelay : wipe.revealDuration + revealTail + 24;
        wipe.primeCovered();
        if (index === 3 && wipe.persistBackground) {
            wipe.persistBackground();
        }
        root.classList.add('about-ready');
        nextFrame(function () {
            if (token !== transitionToken) {
                return;
            }
            wipe.reveal();
            schedule(function () {
                if (scenes[index]) {
                    scenes[index].classList.remove('is-entering');
                }
                playSceneMotion(index, 'enter', direction);
            }, sceneMotionDelay, token);
            if (wipe.uiMotionDelay) {
                schedule(playUiEntrance, wipe.uiMotionDelay, token);
            } else {
                playUiEntrance();
            }
        });
        schedule(function () {
            finishTransition(token);
        }, Math.max(Math.max(wipe.revealDuration + revealTail, sceneMotionDelay + sceneMotionDuration(index, 'enter')) + 220, 1420) + 120, token);
    }

    progress.forEach(function (button) {
        button.addEventListener('click', function () {
            var target = parseInt(button.getAttribute('data-about-go'), 10);
            if (!isNaN(target)) {
                navigate(target, { source: 'control' });
            }
        });
    });

    story.addEventListener('wheel', handleWheel, { passive: false });
    story.addEventListener('touchstart', handleTouchStart, { passive: true });
    story.addEventListener('touchmove', handleTouchMove, { passive: false });
    story.addEventListener('touchend', handleTouchEnd, { passive: true });
    document.addEventListener('keydown', handleKeydown, false);

    window.addEventListener('resize', function () {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(function () {
            if (!transitioning) {
                placeScene(active);
            }
            if (dotFieldController) {
                dotFieldController.resize();
            }
        }, 100);
    });

    if (motionQuery) {
        var motionChange = function (event) {
            reducedMotion = event.matches;
            if (reducedMotion && transitioning) {
                cancelTransitionAtTarget();
            }
            if (glitchController) {
                glitchController.setActive(!reducedMotion && active === 3 && !transitioning);
            }
        };
        if (motionQuery.addEventListener) {
            motionQuery.addEventListener('change', motionChange);
        } else if (motionQuery.addListener) {
            motionQuery.addListener(motionChange);
        }
    }

    dotFieldController = createDotFieldController();
    glitchController = createGlitchController();
    var initial = readInitialScene();
    commitScene(initial, false);
    transitioning = true;
    transitionTarget = initial;
    transitionToken += 1;
    runInitialEntrance(initial);
}());
