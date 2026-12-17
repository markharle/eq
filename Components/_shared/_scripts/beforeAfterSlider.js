/**
 * beforeAfterSlider.js
 * -----------------------------------------------------------------------
 * Before / After comparison slider.
 * Based on: https://effect-labs.com/en/pages/blog/slider-avant-apres.html
 *
 * REVISION - pointer events + safe auto-init
 * -----------------------------------------------------------------------
 *  - Uses Pointer Events instead of mouse events, so dragging works with
 *    a mouse, a finger (phones/tablets) and a pen.
 *  - touch-action: pan-y is set on the slider, so a horizontal drag moves
 *    the slider while a vertical swipe still scrolls the page.
 *  - Pointer capture keeps the drag tracking even if the finger/cursor
 *    leaves the slider mid-drag.
 *  - Keyboard support: the handle is focusable; Left/Right arrows move it
 *    5% (Shift = 10%), Home/End jump to 0% / 100%.
 *  - Auto-init no longer throws when the page has no slider at load time
 *    (e.g. the Project details page, where build-project-details.js
 *    injects the slider later and calls initComparisonSlider() itself).
 *    It also initialises EVERY .comparison-slider on the page, not just
 *    the first.
 *  - Calling initComparisonSlider() twice on the same slider is harmless.
 *
 * Public API (global, unchanged name):
 *   initComparisonSlider(containerElement)
 *
 * Expected markup (unchanged):
 *   <div class="comparison-slider">
 *     <div class="comparison-layer after"><img ...></div>
 *     <div class="comparison-layer before"><img ...></div>
 *     <div class="comparison-handle"></div>
 *     ...
 *   </div>
 * -----------------------------------------------------------------------
 */

function initComparisonSlider(container) {
  if (!container || container.getAttribute('data-slider-ready') === 'true') { return; }

  var before = container.querySelector('.comparison-layer.before') || container.querySelector('.before');
  var handle = container.querySelector('.comparison-handle');
  if (!before || !handle) {
    console.warn('[BeforeAfterSlider] Missing .before layer or .comparison-handle - slider not initialised.');
    return;
  }

  container.setAttribute('data-slider-ready', 'true');

  var isDragging     = false;
  var currentPercent = 50;

  // Horizontal drags go to the slider; vertical swipes still scroll the page.
  container.style.touchAction = 'pan-y';

  // Stop the browser's native image drag/ghost image from hijacking the gesture.
  container.addEventListener('dragstart', function (e) { e.preventDefault(); });

  // -- Keyboard / screen-reader support on the handle -----------------------
  handle.setAttribute('tabindex', '0');
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-label', 'Before and after comparison');
  handle.setAttribute('aria-valuemin', '0');
  handle.setAttribute('aria-valuemax', '100');

  // Start from wherever the CSS places the handle (falls back to 50%).
  var rect0 = container.getBoundingClientRect();
  var handleLeft = parseFloat(window.getComputedStyle(handle).left);
  if (rect0.width > 0 && !isNaN(handleLeft)) {
    currentPercent = Math.max(0, Math.min(100, (handleLeft / rect0.width) * 100));
  }
  handle.setAttribute('aria-valuenow', String(Math.round(currentPercent)));

  // Pointer X position -> percentage of the slider width
  function getPercent(clientX) {
    var rect = container.getBoundingClientRect();
    if (rect.width === 0) { return currentPercent; }
    var x = clientX - rect.left;
    return Math.max(0, Math.min(100, (x / rect.width) * 100));
  }

  // Moves the mask and the handle
  function updateSlider(percent) {
    currentPercent = percent;
    before.style.clipPath = 'inset(0 ' + (100 - percent) + '% 0 0)';
    handle.style.left = percent + '%';
    handle.setAttribute('aria-valuenow', String(Math.round(percent)));
  }

  // -- Pointer events (mouse, touch and pen) ---------------------------------
  container.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) { return; } // left button only
    isDragging = true;
    if (container.setPointerCapture) {
      try { container.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    updateSlider(getPercent(e.clientX));
  });

  container.addEventListener('pointermove', function (e) {
    if (!isDragging) { return; }
    updateSlider(getPercent(e.clientX));
  });

  function endDrag(e) {
    if (!isDragging) { return; }
    isDragging = false;
    if (container.releasePointerCapture && e && e.pointerId !== undefined) {
      try { container.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  }

  container.addEventListener('pointerup', endDrag);
  container.addEventListener('pointercancel', endDrag);
  container.addEventListener('lostpointercapture', endDrag);

  // -- Keyboard ------------------------------------------------------------
  handle.addEventListener('keydown', function (e) {
    var step = e.shiftKey ? 10 : 5;
    var next = null;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown')     { next = currentPercent - step; }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { next = currentPercent + step; }
    else if (e.key === 'Home')                              { next = 0; }
    else if (e.key === 'End')                               { next = 100; }

    if (next !== null) {
      e.preventDefault();
      updateSlider(Math.max(0, Math.min(100, next)));
    }
  });
}

// Initialisation - every slider already on the page (none is fine).
// Sliders injected later must call initComparisonSlider() themselves.
(function () {
  function initAll() {
    document.querySelectorAll('.comparison-slider').forEach(initComparisonSlider);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }
})();
