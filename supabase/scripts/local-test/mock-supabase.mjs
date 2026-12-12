// A pretend Supabase client for local tests: an in-memory database, no network.
// Supports only what notify-customer uses (select/eq/neq/not/or/maybeSingle, upsert, delete,
// auth.admin.getUserById, rpc).

export const db = { service_tickets: [], profiles: [], motorcycles: [], app_settings: [], notification_log: [], sms_send_log: [], messages: [] };
export const authUsers = {};

class Query {
  constructor(table) {
    this.table = table;
    this.filters = [];
    this.op = 'select';
    this.single = false;
  }
  select(_cols, opts) {
    if (opts?.count) this.countOnly = true;
    return this;
  }
  eq(col, val) {
    this.filters.push((r) => r[col] === val);
    return this;
  }
  gte(col, val) {
    this.filters.push((r) => r[col] !== null && r[col] !== undefined && r[col] >= val);
    return this;
  }
  insert(row) {
    this.op = 'insert';
    this.row = row;
    return this;
  }
  neq(col, val) {
    this.filters.push((r) => r[col] !== val);
    return this;
  }
  not(col, op, val) {
    if (op === 'is' && val === null) this.filters.push((r) => r[col] !== null && r[col] !== undefined);
    return this;
  }
  // e.g. "paid_at.gte.2026-01-01T00:00:00Z,updated_at.gte.2026-01-01T00:00:00Z"
  or(expr) {
    const parts = expr.split(',').map((p) => {
      const [col, op, ...rest] = p.split('.');
      return { col, op, val: rest.join('.') };
    });
    this.filters.push((r) => parts.some(({ col, op, val }) => op === 'gte' && r[col] && r[col] >= val));
    return this;
  }
  maybeSingle() {
    this.single = true;
    return this;
  }
  upsert(row, { onConflict } = {}) {
    this.op = 'upsert';
    this.row = row;
    this.keys = (onConflict || '').split(',');
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  run() {
    const rows = db[this.table];
    if (this.op === 'insert') {
      rows.push({ id: rows.length + 1, sent_at: new Date().toISOString(), ...this.row });
      return { data: null, error: null };
    }
    if (this.op === 'upsert') {
      const clash = rows.find((r) => this.keys.every((k) => r[k] === this.row[k]));
      if (clash) return { data: [], error: null };
      const saved = { id: `log-${rows.length + 1}`, ...this.row };
      rows.push(saved);
      return { data: [{ id: saved.id }], error: null };
    }
    const match = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'delete') {
      db[this.table] = rows.filter((r) => !match.includes(r));
      return { data: null, error: null };
    }
    if (this.countOnly) return { count: match.length, data: null, error: null };
    let data = match.map((r) => ({ ...r }));
    if (this.table === 'service_tickets') {
      data = data.map((t) => ({ ...t, motorcycles: db.motorcycles.find((m) => m.id === t.motorcycle_id) || null }));
    }
    return { data: this.single ? data[0] ?? null : data, error: null };
  }
  then(resolve, reject) {
    try {
      resolve(this.run());
    } catch (e) {
      reject(e);
    }
  }
}

export function createClient() {
  return {
    from: (table) => new Query(table),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: { getUserById: async (id) => ({ data: { user: authUsers[id] ? { email: authUsers[id] } : null } }) } },
  };
}
