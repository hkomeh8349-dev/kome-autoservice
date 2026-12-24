/* =====================================================================
   Kome Autoservice — Liquid Glass UI Engine
   Sound Effects (Web Audio API), Theme Manager, Spring Capsules,
   Command Palette (⌘K), OTP Fusion, Undo Snackbar, Split Confirm
   ===================================================================== */

(function () {
  'use strict';

  /* ---------- 1. Modern Flagship UI Sound Engine (Web Audio API) ---------- */
  // Inspired by visionOS / Linear / Arc: optical clicks, pentatonic glass keys,
  // silky low-pass harmonics, and dynamics compression (0ms latency, zero files).
  const SOUND_KEY = 'kome_sound_muted';
  let audioCtx = null;
  let masterGain = null;
  let noiseBuf = null;
  let lastHoverAt = 0;

  function hasSoundToggleUI() {
    return !!document.querySelector('[data-sound-toggle]');
  }

  function ensureAudio() {
    if (hasSoundToggleUI() && KomeSound.muted) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) {
        audioCtx = new AC();
        // Warm studio chain: masterGain -> gentle silk low-pass -> compressor -> destination
        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.003;
        comp.release.value = 0.14;
        comp.connect(audioCtx.destination);

        const silkFilter = audioCtx.createBiquadFilter();
        silkFilter.type = 'lowpass';
        silkFilter.frequency.value = 6200;
        silkFilter.Q.value = 0.65;
        silkFilter.connect(comp);

        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.9;
        masterGain.connect(silkFilter);

        // Precompute short soft noise buffer once for crisp tactile transients
        const sr = audioCtx.sampleRate;
        const len = Math.floor(sr * 0.08);
        noiseBuf = audioCtx.createBuffer(1, len, sr);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.018));
        }
      }
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  // Unlock AudioContext on first user gesture so every interaction plays smoothly
  const unlockAudioOnce = () => {
    ensureAudio();
    document.removeEventListener('pointerdown', unlockAudioOnce, true);
    document.removeEventListener('keydown', unlockAudioOnce, true);
  };
  document.addEventListener('pointerdown', unlockAudioOnce, { capture: true, passive: true });
  document.addEventListener('keydown', unlockAudioOnce, { capture: true, passive: true });

  function tone(freq, opts = {}) {
    const ctx = ensureAudio();
    if (!ctx || !masterGain) return;
    const {
      type = 'sine',
      duration = 0.08,
      gain = 0.04,
      endFreq = null,
      delay = 0,
      attack = 0.006,
      filterFreq = null
    } = opts;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq != null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
      }
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(gain, now + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      if (filterFreq) {
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(filterFreq, now);
        osc.connect(f);
        f.connect(g);
      } else {
        osc.connect(g);
      }
      g.connect(masterGain);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    } catch (e) {}
  }

  function airTransient(opts = {}) {
    const ctx = ensureAudio();
    if (!ctx || !masterGain || !noiseBuf) return;
    const { freq = 1900, q = 1.4, gain = 0.025, duration = 0.035, delay = 0, type = 'bandpass' } = opts;
    try {
      const now = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const flt = ctx.createBiquadFilter();
      flt.type = type;
      flt.frequency.setValueAtTime(freq, now);
      flt.Q.setValueAtTime(q, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(gain, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      src.connect(flt);
      flt.connect(g);
      g.connect(masterGain);
      src.start(now);
      src.stop(now + duration + 0.015);
    } catch (e) {}
  }

  const ICON_SVG_VOL_ON = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
  const ICON_SVG_VOL_OFF = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>';
  const ICON_SVG_SUN = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>';
  const ICON_SVG_MOON = '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';

  const KomeSound = {
    muted: (() => {
      try {
        // Storefront has no mute toggle, so always stay unmuted there
        return localStorage.getItem(SOUND_KEY) === '1';
      } catch (e) { return false; }
    })(),
    setMuted(m) {
      this.muted = !!m;
      try { localStorage.setItem(SOUND_KEY, this.muted ? '1' : '0'); } catch (e) {}
      this.syncButtons();
      if (!this.muted) this.click();
    },
    toggle() {
      this.setMuted(!this.muted);
    },
    syncButtons() {
      document.querySelectorAll('[data-sound-toggle]').forEach(btn => {
        btn.classList.toggle('active', !this.muted);
        btn.setAttribute('aria-pressed', String(!this.muted));
        btn.title = this.muted ? 'روشن کردن افکت صوتی' : 'قطع افکت صوتی';
        const iconWrap = btn.querySelector('[data-sound-icon]');
        if (iconWrap) iconWrap.innerHTML = this.muted ? ICON_SVG_VOL_OFF : ICON_SVG_VOL_ON;
        const label = btn.querySelector('[data-sound-label]');
        if (label) label.textContent = this.muted ? 'صدا: قطع' : 'صدا: وصل';
      });
    },
    // Tactile frosted-glass haptic tap
    click() {
      airTransient({ freq: 2400, q: 1.8, gain: 0.032, duration: 0.022 });
      tone(680, { type: 'sine', duration: 0.048, gain: 0.042, endFreq: 250, attack: 0.002 });
      tone(1360, { type: 'triangle', duration: 0.024, gain: 0.012, endFreq: 620, attack: 0.002 });
    },
    // Airy crystalline magnetic tick
    hover() {
      const now = Date.now();
      if (now - lastHoverAt < 120) return;
      lastHoverAt = now;
      tone(1820, { type: 'sine', duration: 0.028, gain: 0.01, endFreq: 2240, attack: 0.003 });
    },
    // Liquid morph droplet glide
    tab() {
      airTransient({ freq: 1450, q: 0.9, gain: 0.016, duration: 0.055 });
      tone(370, { type: 'sine', duration: 0.095, gain: 0.036, endFreq: 554.37, attack: 0.008 });
      tone(554.37, { type: 'sine', duration: 0.11, gain: 0.02, endFreq: 739.99, delay: 0.02, attack: 0.01 });
    },
    // Spatial glass panel slide
    menu(open) {
      if (open) {
        airTransient({ freq: 1100, q: 0.7, gain: 0.02, duration: 0.09 });
        tone(246.94, { type: 'sine', duration: 0.14, gain: 0.034, endFreq: 493.88, attack: 0.012 });
        tone(369.99, { type: 'sine', duration: 0.16, gain: 0.018, endFreq: 659.25, delay: 0.025, attack: 0.014 });
      } else {
        airTransient({ freq: 820, q: 0.8, gain: 0.014, duration: 0.065 });
        tone(466.16, { type: 'sine', duration: 0.11, gain: 0.026, endFreq: 220, attack: 0.008 });
      }
    },
    // F-major pentatonic crystal key for OTP digits
    otpDigit(idx) {
      const notes = [698.46, 783.99, 880.0, 1046.5];
      const f = notes[idx % notes.length];
      airTransient({ freq: 3200, q: 2.2, gain: 0.014, duration: 0.018 });
      tone(f, { type: 'sine', duration: 0.16, gain: 0.042, attack: 0.003 });
      tone(f * 2, { type: 'sine', duration: 0.09, gain: 0.014, attack: 0.003 });
    },
    // Lush Fmaj9 liquid bloom chord on OTP verified
    otpVerified() {
      const chord = [523.25, 659.25, 783.99, 987.77, 1174.66];
      chord.forEach((f, i) => {
        tone(f, { type: 'sine', duration: 0.42 + i * 0.06, gain: 0.032, delay: i * 0.055, attack: 0.008 });
        tone(f * 2, { type: 'triangle', duration: 0.22, gain: 0.009, delay: i * 0.055, attack: 0.005 });
      });
    },
    // Warm double-marimba confirm
    success() {
      tone(523.25, { type: 'sine', duration: 0.14, gain: 0.038, delay: 0, attack: 0.005 });
      tone(783.99, { type: 'sine', duration: 0.24, gain: 0.036, delay: 0.075, attack: 0.005 });
      tone(1567.98, { type: 'sine', duration: 0.12, gain: 0.01, delay: 0.08, attack: 0.004 });
    },
    // Velvet lock chime for saving profile/cars
    save() {
      airTransient({ freq: 2600, q: 1.5, gain: 0.015, duration: 0.02 });
      tone(587.33, { type: 'sine', duration: 0.15, gain: 0.034, attack: 0.004 });
      tone(880.0, { type: 'sine', duration: 0.28, gain: 0.034, delay: 0.06, attack: 0.006 });
      tone(1174.66, { type: 'sine', duration: 0.26, gain: 0.018, delay: 0.11, attack: 0.006 });
    },
    // Refined muted glass thud on error (never harsh)
    error() {
      tone(220, { type: 'triangle', duration: 0.14, gain: 0.048, endFreq: 146.83, filterFreq: 520, attack: 0.004 });
      tone(174.61, { type: 'triangle', duration: 0.18, gain: 0.042, endFreq: 123.47, delay: 0.09, filterFreq: 460, attack: 0.004 });
    },
    // Smooth liquid rewind
    undo() {
      tone(740, { type: 'sine', duration: 0.11, gain: 0.03, endFreq: 392, attack: 0.006 });
    },
    // Celestial pentatonic glass harp for star rating
    star(n) {
      const harp = [523.25, 587.33, 659.25, 783.99, 880.0];
      const f = harp[Math.max(0, Math.min(4, (n || 1) - 1))];
      tone(f, { type: 'sine', duration: 0.24, gain: 0.038, attack: 0.004 });
      tone(f * 2, { type: 'sine', duration: 0.14, gain: 0.013, attack: 0.004 });
    },
    sphere() {
      tone(329.63, { type: 'sine', duration: 0.24, gain: 0.035, endFreq: 659.25 });
      tone(659.25, { type: 'sine', duration: 0.28, gain: 0.028, delay: 0.11, endFreq: 987.77 });
    }
  };

  /* ---------- 2. Night / Day Theme Manager ---------- */
  const THEME_KEY = 'kome_theme';
  const KomeTheme = {
    current: (() => {
      try { return localStorage.getItem(THEME_KEY) || 'dark'; } catch (e) { return 'dark'; }
    })(),
    apply(theme) {
      this.current = theme === 'light' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', this.current);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', this.current === 'light' ? '#eef1f5' : '#05080f');
      try { localStorage.setItem(THEME_KEY, this.current); } catch (e) {}
      this.syncButtons();
    },
    toggle() {
      KomeSound.tab();
      this.apply(this.current === 'dark' ? 'light' : 'dark');
    },
    syncButtons() {
      const isLight = this.current === 'light';
      document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
        btn.classList.toggle('active', isLight);
        btn.title = isLight ? 'تغییر به حالت شب' : 'تغییر به حالت روز';
        const iconWrap = btn.querySelector('[data-theme-icon]');
        if (iconWrap) iconWrap.innerHTML = isLight ? ICON_SVG_MOON : ICON_SVG_SUN;
        const label = btn.querySelector('[data-theme-label]');
        if (label) label.textContent = isLight ? 'حالت شب' : 'حالت روز';
      });
    }
  };
  // Apply immediately before paint
  document.documentElement.setAttribute('data-theme', KomeTheme.current);

  /* ---------- 3. Floating Snackbar / Toast with Undo ---------- */
  const KomeToast = {
    getHost() {
      let host = document.getElementById('lg-snackbar-host');
      if (!host) {
        host = document.createElement('div');
        host.id = 'lg-snackbar-host';
        host.className = 'lg-snackbar-host';
        document.body.appendChild(host);
      }
      return host;
    },
    show(message, opts = {}) {
      const {
        type = 'success',
        duration = 4500,
        undoLabel = 'بازگردانی',
        onUndo = null
      } = opts;
      const host = this.getHost();
      const el = document.createElement('div');
      el.className = `lg-snackbar ${type === 'error' ? 'error' : 'success'}`;
      el.style.setProperty('--ttl', `${duration}ms`);

      const msgSpan = document.createElement('span');
      msgSpan.className = 'flex-1 leading-snug';
      msgSpan.textContent = message;
      el.appendChild(msgSpan);

      let removed = false;
      const dismiss = () => {
        if (removed) return;
        removed = true;
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 290);
      };

      if (typeof onUndo === 'function') {
        const undoBtn = document.createElement('button');
        undoBtn.type = 'button';
        undoBtn.className = 'lg-snackbar-undo';
        undoBtn.textContent = undoLabel;
        undoBtn.onclick = () => {
          KomeSound.undo();
          try { onUndo(); } catch (e) {}
          dismiss();
        };
        el.appendChild(undoBtn);
      }

      const bar = document.createElement('div');
      bar.className = 'lg-snackbar-bar';
      el.appendChild(bar);

      host.appendChild(el);
      if (type === 'error') KomeSound.error();
      else KomeSound.success();

      setTimeout(dismiss, duration);
      return dismiss;
    }
  };

  /* ---------- 4. Spring Capsule Indicators (Sidebar, Liquid Tabs, Float Nav) ---------- */
  const KomeSpringCapsule = {
    moveSidebar(navEl, activeBtn) {
      if (!navEl) return;
      let cap = navEl.querySelector('.lg-active-capsule');
      if (!cap) {
        cap = document.createElement('div');
        cap.className = 'lg-active-capsule';
        navEl.prepend(cap);
      }
      if (!activeBtn) {
        cap.style.opacity = '0';
        return;
      }
      const top = activeBtn.offsetTop;
      const h = activeBtn.offsetHeight || 42;
      cap.style.opacity = '1';
      cap.style.height = `${h}px`;
      cap.style.transform = `translate3d(0, ${top}px, 0)`;
    },
    moveHorizontalPill(container, activeBtn, pillSelector = '.lg-liquid-tab-pill') {
      if (!container || !activeBtn) return;
      const pill = container.querySelector(pillSelector);
      if (!pill) return;
      const cRect = container.getBoundingClientRect();
      const bRect = activeBtn.getBoundingClientRect();
      if (!cRect.width || !bRect.width) return;
      // Right-relative offset for RTL robustness
      const rightOffset = cRect.right - bRect.right;
      pill.style.opacity = '1';
      pill.style.width = `${bRect.width}px`;
      pill.style.right = '0px';
      pill.style.transform = `translateX(${-rightOffset}px)`;
    },
    syncAll() {
      document.querySelectorAll('[data-lg-sidebar-nav]').forEach(nav => {
        const active = nav.querySelector('.lg-sb-item.active');
        this.moveSidebar(nav, active);
      });
      document.querySelectorAll('[data-lg-liquid-tabs]').forEach(group => {
        const active = group.querySelector('.lg-liquid-tab.active');
        this.moveHorizontalPill(group, active, '.lg-liquid-tab-pill');
      });
      document.querySelectorAll('[data-lg-float-nav]').forEach(group => {
        const active = group.querySelector('.active');
        this.moveHorizontalPill(group, active, '.lg-nav-pill-bg');
      });
    }
  };

  /* ---------- 5. Liquid Ripple & Melt Save Helper ---------- */
  function attachRipple(btn, evt) {
    if (!btn || !btn.classList.contains('lg-btn-liquid')) return;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'lg-ripple';
    ripple.style.width = ripple.style.height = `${size}px`;
    const x = evt && typeof evt.clientX === 'number' ? evt.clientX - rect.left - size / 2 : rect.width / 2 - size / 2;
    const y = evt && typeof evt.clientY === 'number' ? evt.clientY - rect.top - size / 2 : rect.height / 2 - size / 2;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 680);
  }

  function flashSavedButton(btn, text = 'ذخیره شد ✓', duration = 1600) {
    if (!btn) return;
    const orig = btn.dataset.origHtml || btn.innerHTML;
    btn.dataset.origHtml = orig;
    btn.classList.add('lg-btn-saved');
    btn.innerHTML = text;
    KomeSound.success();
    setTimeout(() => {
      btn.classList.remove('lg-btn-saved');
      btn.innerHTML = orig;
      if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
    }, duration);
  }

  /* ---------- 6. Split Confirm Dual-Stage Button ---------- */
  function armSplitConfirm(wrapperEl) {
    if (!wrapperEl) return;
    KomeSound.click();
    wrapperEl.classList.add('armed');
    clearTimeout(wrapperEl._timer);
    wrapperEl._timer = setTimeout(() => wrapperEl.classList.remove('armed'), 5000);
  }
  function cancelSplitConfirm(wrapperEl) {
    if (!wrapperEl) return;
    clearTimeout(wrapperEl._timer);
    wrapperEl.classList.remove('armed');
    KomeSound.undo();
  }

  /* ---------- 7. OTP Fusion Component (Smoked Optical Glass) ---------- */
  function normalizeDigits(str) {
    return String(str || '')
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  }

  const KomeOtpFusion = {
    instances: {},
    mount(containerId, hiddenInputId, options = {}) {
      const wrap = document.getElementById(containerId);
      const hidden = document.getElementById(hiddenInputId);
      if (!wrap || !hidden) return null;

      const length = options.length || 4;
      const onComplete = options.onComplete || null;

      wrap.classList.add('lg-otp-fusion');
      wrap.innerHTML = `
        <div class="lg-otp-boxes">
          ${Array.from({ length }).map((_, i) =>
            `<input type="text" inputmode="numeric" maxlength="1" autocomplete="one-time-code" class="lg-otp-box" data-idx="${i}" aria-label="رقم ${i + 1}">`
          ).join('')}
        </div>
        <div class="lg-otp-verified-capsule" aria-live="polite">
          <svg class="lg-otp-check w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 13l4 4L19 7"></path>
          </svg>
          <span>تأیید شد / Verified</span>
        </div>
      `;

      const boxes = Array.from(wrap.querySelectorAll('.lg-otp-box'));

      const syncHidden = () => {
        const val = boxes.map(b => b.value).join('');
        hidden.value = val;
        boxes.forEach(b => b.classList.toggle('filled', b.value.length > 0));
        return val;
      };

      boxes.forEach((box, idx) => {
        box.addEventListener('input', () => {
          wrap.classList.remove('is-error');
          const clean = normalizeDigits(box.value).replace(/\D/g, '');
          if (clean.length > 1) {
            clean.slice(0, length - idx).split('').forEach((ch, offset) => {
              if (boxes[idx + offset]) boxes[idx + offset].value = ch;
            });
            const nextIdx = Math.min(length - 1, idx + clean.length);
            boxes[nextIdx].focus();
          } else {
            box.value = clean.slice(0, 1);
            if (box.value) {
              KomeSound.otpDigit(idx);
              if (idx < length - 1) boxes[idx + 1].focus();
            }
          }
          const code = syncHidden();
          if (code.length === length && typeof onComplete === 'function') {
            setTimeout(() => onComplete(code), 120);
          }
        });

        box.addEventListener('keydown', (e) => {
          if (e.key === 'Backspace' && !box.value && idx > 0) {
            boxes[idx - 1].value = '';
            boxes[idx - 1].focus();
            syncHidden();
          } else if (e.key === 'ArrowLeft' && idx > 0) {
            boxes[idx - 1].focus();
          } else if (e.key === 'ArrowRight' && idx < length - 1) {
            boxes[idx + 1].focus();
          }
        });

        box.addEventListener('paste', (e) => {
          e.preventDefault();
          const text = normalizeDigits((e.clipboardData || window.clipboardData).getData('text')).replace(/\D/g, '').slice(0, length);
          text.split('').forEach((ch, i) => { if (boxes[i]) boxes[i].value = ch; });
          const next = boxes[Math.min(length - 1, text.length)];
          if (next) next.focus();
          const code = syncHidden();
          if (code.length > 0) KomeSound.otpDigit(Math.min(3, code.length - 1));
          if (code.length === length && typeof onComplete === 'function') {
            setTimeout(() => onComplete(code), 120);
          }
        });
      });

      const api = {
        focusFirst() {
          wrap.classList.remove('is-verified', 'is-error');
          setTimeout(() => boxes[0]?.focus(), 80);
        },
        reset() {
          wrap.classList.remove('is-verified', 'is-error');
          boxes.forEach(b => { b.value = ''; b.classList.remove('filled'); });
          hidden.value = '';
        },
        triggerVerified() {
          wrap.classList.remove('is-error');
          wrap.classList.add('is-verified');
          KomeSound.otpVerified();
        },
        triggerError() {
          wrap.classList.remove('is-verified');
          wrap.classList.remove('is-error');
          void wrap.offsetWidth;
          wrap.classList.add('is-error');
          KomeSound.error();
          setTimeout(() => {
            boxes.forEach(b => { b.value = ''; b.classList.remove('filled'); });
            hidden.value = '';
            boxes[0]?.focus();
          }, 520);
        }
      };

      this.instances[hiddenInputId] = api;
      return api;
    }
  };

  /* ---------- 8. Command Palette (⌘K / Ctrl+K) ---------- */
  const KomeCmdK = {
    getItems: () => [],
    init(providerFn) {
      if (typeof providerFn === 'function') this.getItems = providerFn;
      if (!document.getElementById('lg-cmd-backdrop')) {
        const el = document.createElement('div');
        el.id = 'lg-cmd-backdrop';
        el.className = 'lg-cmd-backdrop';
        el.innerHTML = `
          <div class="lg-cmd-modal" role="dialog" aria-modal="true" aria-label="جستجوی سریع">
            <div class="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--divider)]">
              <i data-lucide="search" class="w-4 h-4 text-[var(--accent)] shrink-0"></i>
              <input id="lg-cmd-input" type="search" placeholder="جستجوی سریع در صفحات، خدمات یا محصولات..." class="w-full bg-transparent text-xs font-bold text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none">
              <button type="button" onclick="KomeCmdK.close()" class="text-[10px] px-2 py-0.5 rounded-lg border border-[var(--glass-border)] text-[var(--text-muted)]">ESC</button>
            </div>
            <div id="lg-cmd-list" class="p-2 max-h-[54vh] overflow-y-auto space-y-0.5"></div>
          </div>
        `;
        el.addEventListener('click', (e) => { if (e.target === el) this.close(); });
        document.body.appendChild(el);
        document.getElementById('lg-cmd-input').addEventListener('input', () => this.render());
      }

      if (!window._komeCmdBound) {
        window._komeCmdBound = true;
        document.addEventListener('keydown', (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            this.open();
          } else if (e.key === 'Escape') {
            this.close();
          }
        });
      }
    },
    open() {
      const bd = document.getElementById('lg-cmd-backdrop');
      if (!bd) return;
      KomeSound.menu(true);
      bd.classList.add('open');
      const input = document.getElementById('lg-cmd-input');
      input.value = '';
      this.render();
      setTimeout(() => input.focus(), 60);
      if (window.lucide) lucide.createIcons();
    },
    close() {
      const bd = document.getElementById('lg-cmd-backdrop');
      if (!bd || !bd.classList.contains('open')) return;
      bd.classList.remove('open');
      KomeSound.menu(false);
    },
    render() {
      const listEl = document.getElementById('lg-cmd-list');
      const q = (document.getElementById('lg-cmd-input')?.value || '').trim().toLowerCase();
      const items = (this.getItems() || []).filter(item =>
        !q || (item.title + ' ' + (item.subtitle || '') + ' ' + (item.keywords || '')).toLowerCase().includes(q)
      ).slice(0, 14);
      if (!items.length) {
        listEl.innerHTML = `<div class="text-center text-xs text-[var(--text-muted)] py-8">موردی یافت نشد.</div>`;
        return;
      }
      listEl.innerHTML = items.map((it, idx) => `
        <button type="button" class="lg-cmd-item" data-cmd-idx="${idx}">
          <span class="w-8 h-8 rounded-xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] flex items-center justify-center text-[var(--accent)] shrink-0">
            <i data-lucide="${it.icon || 'arrow-left'}" class="w-4 h-4"></i>
          </span>
          <span class="flex-1 min-w-0">
            <span class="block truncate font-black text-[12px]">${it.title}</span>
            ${it.subtitle ? `<span class="block truncate text-[10px] text-[var(--text-muted)] font-medium">${it.subtitle}</span>` : ''}
          </span>
        </button>
      `).join('');
      listEl.querySelectorAll('[data-cmd-idx]').forEach((btn, i) => {
        btn.onclick = () => {
          const item = items[i];
          this.close();
          KomeSound.click();
          if (item && typeof item.action === 'function') item.action();
        };
      });
      if (window.lucide) lucide.createIcons();
    }
  };

  /* ---------- 9. Scrollable Liquid Glass Sphere Onboarding ---------- */
  const KomeOnboarding = {
    mount(overlayId, opts = {}) {
      const overlay = document.getElementById(overlayId);
      if (!overlay) return;
      const key = opts.sessionKey || 'kome_onboarding_seen';
      const forceShow = opts.force === true;
      if (!forceShow && sessionStorage.getItem(key) === '1') {
        overlay.remove();
        return;
      }

      const stage = overlay.querySelector('.lg-sphere-stage');
      const sphere = overlay.querySelector('.lg-sphere');
      const fill = overlay.querySelector('.lg-ob-progress-fill');
      let progress = 0; // 0..1
      let dismissed = false;
      let startY = null;

      const updateVisual = () => {
        const clamped = Math.max(0, Math.min(1, progress));
        if (stage) {
          stage.style.transform = `translateY(${-clamped * 260}px) scale(${1 + clamped * 0.24})`;
        }
        if (sphere) {
          sphere.style.borderRadius = clamped > 0.3 ? `${50 - clamped * 12}%` : '50%';
          sphere.style.boxShadow = `0 24px 64px rgba(0,0,0,0.6), 0 0 ${42 + clamped * 70}px rgba(245,158,11,${0.32 + clamped * 0.45}), inset 0 18px 34px rgba(255,255,255,0.28)`;
        }
        if (fill) fill.style.width = `${Math.round(clamped * 100)}%`;
        overlay.style.opacity = String(1 - clamped * 0.45);
      };

      const complete = () => {
        if (dismissed) return;
        dismissed = true;
        progress = 1;
        updateVisual();
        KomeSound.sphere();
        try { sessionStorage.setItem(key, '1'); } catch (e) {}
        overlay.classList.add('dismissed');
        setTimeout(() => { overlay.style.display = 'none'; }, 720);
      };

      const onWheel = (e) => {
        if (dismissed) return;
        if (e.deltaY > 0) {
          progress += Math.min(0.28, e.deltaY / 380);
          updateVisual();
          if (progress >= 0.85) complete();
        } else {
          progress = Math.max(0, progress - 0.08);
          updateVisual();
        }
      };

      const onPointerDown = (e) => { startY = e.clientY || (e.touches && e.touches[0]?.clientY) || 0; };
      const onPointerMove = (e) => {
        if (startY == null || dismissed) return;
        const y = e.clientY || (e.touches && e.touches[0]?.clientY) || startY;
        const dy = startY - y;
        if (dy > 0) {
          progress = Math.min(1, dy / 190);
          updateVisual();
        }
      };
      const onPointerUp = () => {
        if (dismissed) return;
        if (progress >= 0.45) complete();
        else { progress = 0; updateVisual(); }
        startY = null;
      };

      overlay.addEventListener('wheel', onWheel, { passive: true });
      overlay.addEventListener('touchstart', onPointerDown, { passive: true });
      overlay.addEventListener('touchmove', onPointerMove, { passive: true });
      overlay.addEventListener('touchend', onPointerUp);
      if (stage) {
        stage.addEventListener('pointerdown', onPointerDown);
        stage.addEventListener('click', () => complete());
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      overlay.style.display = 'flex';
      overlay.classList.remove('dismissed');
      progress = 0;
      updateVisual();
      this._completeFn = complete;
      this._showFn = () => {
        dismissed = false;
        progress = 0;
        overlay.style.display = 'flex';
        overlay.style.opacity = '1';
        overlay.classList.remove('dismissed');
        updateVisual();
      };
    },
    enter() { if (this._completeFn) this._completeFn(); },
    replay() { if (this._showFn) this._showFn(); }
  };

  /* ---------- Global Delegated Sound & Ripple Listeners ---------- */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button, .lg-sb-item, .lg-liquid-tab, a[role="button"]');
    if (!btn) return;
    if (btn.hasAttribute('data-sound-toggle') || btn.hasAttribute('data-theme-toggle')) return;
    if (btn.classList.contains('lg-btn-liquid')) attachRipple(btn, e);
    if (btn.classList.contains('lg-liquid-tab')) KomeSound.tab();
    else if (!btn.classList.contains('survey-star')) KomeSound.click();
  }, { passive: true });

  document.addEventListener('pointerenter', (e) => {
    if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;
    const t = e.target.closest('.lg-sb-item, .lg-icon-pill, .lg-liquid-tab, .lg-cmd-item');
    if (t) KomeSound.hover();
  }, true);

  window.addEventListener('resize', () => {
    requestAnimationFrame(() => KomeSpringCapsule.syncAll());
  });

  document.addEventListener('DOMContentLoaded', () => {
    KomeTheme.syncButtons();
    KomeSound.syncButtons();
    setTimeout(() => KomeSpringCapsule.syncAll(), 80);
  });

  // Expose globally
  window.KomeSound = KomeSound;
  window.KomeTheme = KomeTheme;
  window.KomeToast = KomeToast;
  window.KomeSpringCapsule = KomeSpringCapsule;
  window.KomeOtpFusion = KomeOtpFusion;
  window.KomeCmdK = KomeCmdK;
  window.KomeOnboarding = KomeOnboarding;
  window.flashSavedButton = flashSavedButton;
  window.armSplitConfirm = armSplitConfirm;
  window.cancelSplitConfirm = cancelSplitConfirm;
})();
