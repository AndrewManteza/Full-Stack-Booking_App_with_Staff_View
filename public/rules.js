// Booking rules shared by the server and the browser demo. Times are minutes after midnight.
globalThis.Rules = {
  services: [
    { id: 'cut', name: 'Haircut', mins: 30, price: 28 },
    { id: 'beard', name: 'Beard trim', mins: 30, price: 18 },
    { id: 'both', name: 'Cut and beard', mins: 60, price: 42 },
    { id: 'kids', name: 'Kids’ cut', mins: 30, price: 20 },
  ],
  barbers: ['Marco', 'Dee', 'Sol'],
  open: 540, close: 1020, step: 30,

  // The half-hour cells one booking fills.
  cells(start, mins) {
    return Array.from({ length: mins / this.step }, (_, i) => start + i * this.step);
  },
  // Start times still free, given the cells already taken.
  free(taken, mins, now = -1) {
    const out = [];
    for (let t = this.open; t + mins <= this.close; t += this.step) {
      if (t > now && this.cells(t, mins).every((c) => !taken.includes(c))) out.push(t);
    }
    return out;
  },
  localDate(d = new Date()) {
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  },
  closed(date) { return new Date(date + 'T12:00').getDay() === 0; },
  nowFor(date) {
    const d = new Date();
    return date === this.localDate(d) ? d.getHours() * 60 + d.getMinutes() : -1;
  },
  // Returns an error message, or null when the booking is acceptable.
  check(b) {
    const s = this.services.find((x) => x.id === b?.service);
    if (!s) return 'Choose a service.';
    if (!this.barbers.includes(b.barber)) return 'Choose a barber.';
    if (typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date) || Number.isNaN(Date.parse(b.date))) return 'Choose a date.';
    if (b.date < this.localDate()) return 'That date has passed.';
    if (this.closed(b.date)) return 'The shop is closed on Sundays.';
    if (!this.free([], s.mins, this.nowFor(b.date)).includes(b.start)) return 'Choose a time during opening hours.';
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 60) return 'Enter your name.';
    return null;
  },
};
