const PREFIX = 'lm_';
function createStore(db) {
  function adapter(client) {
    return {
      async get(collection, key) {
        try { const result = await client.collection(PREFIX + collection).doc(key).get(); const row = Array.isArray(result.data) ? result.data[0] : result.data; if (!row) return null; const { _id, ...value } = row; return value; }
        catch (e) { if (/DATABASE_DOCUMENT_NOT_EXIST|DOCUMENT_NOT_FOUND|does not exist|不存在/.test(String(e.errCode || '') + ' ' + String(e.message || '')) && !/collection|集合/i.test(String(e.message || ''))) return null; throw e; }
      },
      async set(collection, key, value) { await client.collection(PREFIX + collection).doc(key).set({ data: value }); },
      async remove(collection, key) { await client.collection(PREFIX + collection).doc(key).remove(); }
    };
  }
  return Object.assign(adapter(db), {
    async dueReminders(now, limit) { const result = await db.collection(PREFIX + 'reminders').where({ status: 'pending', dueAt: db.command.lte(now) }).orderBy('dueAt', 'asc').limit(limit).get(); return result.data.map(({ _id, ...value }) => value); },
    async all(collection, where) {
      const rows = []; let after = '';
      for (;;) {
        const filter = after ? { ...where, _id: db.command.gt(after) } : where;
        const result = await db.collection(PREFIX + collection).where(filter).orderBy('_id', 'asc').limit(100).get();
        rows.push(...result.data.map(({ _id, ...value }) => ({ ...value, _key: _id })));
        if (result.data.length < 100) return rows;
        after = result.data[result.data.length - 1]._id;
      }
    },
    transaction: work => db.runTransaction(tx => work(adapter(tx))),
    async scan(collection, after, limit = 20) { const r = await db.collection(PREFIX + collection).where(after ? { _id: db.command.gt(after) } : {}).orderBy('_id', 'asc').limit(limit).get(); return r.data.map(({ _id, ...value }) => value); },
    async list(collection, where, limit = 30) { const r = await db.collection(PREFIX + collection).where(where).orderBy('preservedAt', 'desc').limit(limit).get(); return r.data.map(({ _id, ...value }) => value); }
  });
}
module.exports = { createStore, PREFIX };
