/* =====================================================================
   Kome Autoservice — Liquid Glass UI Engine
   Sound Effects (Web Audio API), Theme Manager, Spring Capsules,
   Command Palette (⌘K), OTP Fusion, Undo Snackbar, Split Confirm
   ===================================================================== */

(function () {
  'use strict';

  /* ---------- 1. Subtle UI Sound Synthesizer (Web Audio API) ---------- */
  const SOUND_KEY = 'kome_sound_muted';
  let audioCtx = null;
  let lastHoverAt = 0;

  function ensureAudio() {
    if (KomeSound.muted) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function tone(freq, opts = {}) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const {
      type = 'sine',
      duration = 0.075,
      gain = 0.032,
      endFreq = null,
      delay = 0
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
      g.gain.exponentialRampToValueAtTime(gain, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch (e) {}
  }

  const KomeSound = {
    muted: (() => {
      try { return localStorage.getItem(SOUND_KEY) === '1'; } catch (e) { return false; }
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
        if (iconWrap) {
          iconWrap.innerHTML = `<i data-lucide="${this.muted ? 'volume-x' : 'volume-2'}" class="w-4 h-4"></i>`;
        }
        const label = btn.querySelector('[data-sound-label]');
        if (label) {
          label.textContent = this.muted ? 'صدا: قطع' : 'صدا: وصل';
        }
      });
      if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
    },
    click() {
      tone(520, { type: 'triangle', duration: 0.048, gain: 0.028, endFreq: 310 });
    },
    hover() {
      const now = Date.now();
      if (now - lastHoverAt < 95) return;
      lastHoverAt = now;
      tone(860, { type: 'sine', duration: 0.032, gain: 0.011, endFreq: 980 });
    },
    tab() {
      tone(420, { type: 'sine', duration: 0.06, gain: 0.026, endFreq: 640 });
    },
    menu(open) {
      if (open) {
        tone(280, { type: 'sine', duration: 0.09, gain: 0.028, endFreq: 560 });
      } else {
        tone(520, { type: 'sine', duration: 0.08, gain: 0.022, endFreq: 260 });
      }
    },
    otpDigit(idx) {
      const pitches = [480, 560, 640, 760];
      tone(pitches[idx % pitches.length], { type: 'triangle', duration: 0.065, gain: 0.03, endFreq: pitches[idx % pitches.length] * 1.12 });
    },
    otpVerified() {
      tone(523.25, { type: 'sine', duration: 0.14, gain: 0.042, delay: 0 });
      tone(659.25, { type: 'sine', duration: 0.16, gain: 0.042, delay: 0.08 });
      tone(783.99, { type: 'sine', duration: 0.24, gain: 0.045, delay: 0.17 });
      tone(1046.5, { type: 'sine', duration: 0.34, gain: 0.035, delay: 0.27 });
    },
    success() {
      tone(587.33, { type: 'sine', duration: 0.11, gain: 0.035, delay: 0 });
      tone(880, { type: 'sine', duration: 0.18, gain: 0.032, delay: 0.07 });
    },
    error() {
      tone(220, { type: 'sawtooth', duration: 0.12, gain: 0.022, endFreq: 165, delay: 0 });
      tone(175, { type: 'sawtooth', duration: 0.16, gain: 0.02, endFreq: 130, delay: 0.09 });
    },
    undo() {
      tone(620, { type: 'sine', duration: 0.08, gain: 0.028, endFreq: 420 });
    },
    star(n) {
      const base = 420 + (n - 1) * 95;
      tone(base, { type: 'sine', duration: 0.12, gain: 0.035, endFreq: base * 1.15 });
    },
    sphere() {
      tone(320, { type: 'sine', duration: 0.22, gain: 0.035, endFreq: 680 });
      tone(640, { type: 'sine', duration: 0.26, gain: 0.028, delay: 0.12, endFreq: 960 });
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
        if (iconWrap) {
          iconWrap.innerHTML = `<i data-lucide="${isLight ? 'moon' : 'sun'}" class="w-4 h-4"></i>`;
        }
        const label = btn.querySelector('[data-theme-label]');
        if (label) {
          label.textContent = isLight ? 'حالت شب' : 'حالت روز';
        }
      });
      if (window.lucide && typeof lucide.createIcons === 'function') lucide.createIcons();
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
      cap.style.transform = `translateY(${top}px)`;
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
