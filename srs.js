'use strict';

// Basitleştirilmiş SM-2 aralıklı tekrar algoritması.
// Notlar: 0 = Bilmiyorum, 1 = Zor, 2 = Biliyorum
const SRS = {
  DAY: 86400000,
  LEARNED_INTERVAL: 7, // bu kadar gün veya üstü aralık = "öğrenildi"

  dayStart(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  },

  grade(prev, g, now = Date.now()) {
    const p = prev
      ? { ...prev }
      : { reps: 0, interval: 0, ease: 2.5, lapses: 0, due: now, first: now };

    if (g === 0) {
      if (p.reps > 0) p.lapses++;
      p.reps = 0;
      p.interval = 0;
      p.ease = Math.max(1.3, p.ease - 0.2);
      p.due = now;
    } else {
      if (g === 1) {
        p.interval = p.reps === 0 ? 1 : Math.max(p.interval + 1, Math.round(p.interval * 1.2));
        p.ease = Math.max(1.3, p.ease - 0.15);
      } else {
        p.interval = p.reps === 0 ? 1 : p.reps === 1 ? 3 : Math.round(p.interval * p.ease);
        p.ease = Math.min(3.0, p.ease + 0.05);
      }
      p.reps++;
      p.due = this.dayStart(now) + p.interval * this.DAY;
    }
    p.last = now;
    return p;
  },

  status(p) {
    if (!p) return 'new';
    return p.interval >= this.LEARNED_INTERVAL ? 'learned' : 'learning';
  },

  isDue(p, now = Date.now()) {
    return !!p && p.due <= now;
  },
};
