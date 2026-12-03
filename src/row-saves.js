// Per-student row draft queue for Markbook entry (ported from Termbook's RowSave).
// Call flush() on row exit or explicit save; concurrent edits during a save are queued safely.

export class RowSave {
  constructor({ save, confirmed, notify, scores, revision }) {
    this.save = save;
    this.confirmed = confirmed;
    this.notify = notify;
    this.saved = Array.isArray(scores) ? scores.slice() : [];
    this.scores = Array.isArray(scores) ? scores.slice() : [];
    this.revision = revision ?? 0;
    this.valid = true;
    this.error = null;
    this.task = null;
  }

  get dirty() {
    return !this.valid || JSON.stringify(this.scores) !== JSON.stringify(this.saved);
  }

  edit(scores, valid) {
    this.scores = Array.isArray(scores) ? scores.slice() : [];
    this.valid = Boolean(valid);
    this.notify();
  }

  discard() {
    this.scores = this.saved.slice();
    this.valid = true;
    this.error = null;
    this.notify();
  }

  flush() {
    if (this.task) return this.task;
    if (!this.dirty && !this.error) return Promise.resolve();
    this.task = Promise.resolve().then(async () => {
      while (this.dirty || this.error) {
        if (!this.valid) throw new Error('Check the highlighted mark before saving.');
        const scores = this.scores.slice();
        const result = await this.save(scores, this.revision);
        this.saved = scores;
        this.revision = result?.revision ?? (this.revision + 1);
        this.error = null;
        this.confirmed?.(scores, this.revision);
      }
    }).catch(error => {
      this.error = error;
      throw error;
    }).finally(() => {
      this.task = null;
      this.notify();
    });
    this.notify();
    return this.task;
  }
}
