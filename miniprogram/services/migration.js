const account = require('./account');
const cloud = require('./cloudClient');
const { uid } = require('./repository');
async function migrate(familyId) {
  const session = account.snapshot(), state = account.legacy();
  if (!session || !state) throw cloud.error('NOT_FOUND', '没有可迁移的旧资料');
  if (!session.families.some(f => f.id === familyId)) throw cloud.error('FORBIDDEN', '请先选择一个自己的家族');
  const vault = account.getVault(), key = 'migration_' + session.user.id + '_' + familyId;
  const job = vault.read(key) || { requestId: uid('migration'), personId: null, done: false };
  vault.write(key, job);
  if (!job.personId) { job.personId = await account.createPerson(state.person, job.requestId, familyId); vault.write(key, job); }
  if (!job.done) {
    const audio = {};
    for (let i = 0; i < state.records.length; i++) {
      const r = state.records[i]; if (!r.audioPath) continue;
      const asset = await account.prepareAudio({ userId: session.user.id, personId: job.personId }, { id: job.requestId + '_' + i }, r.audioPath);
      audio[r.id] = { assetId: asset.id, fileID: asset.fileID };
    }
    const fs = wx.getFileSystemManager(), path = wx.env.USER_DATA_PATH + '/migration-' + job.requestId + '.json';
    fs.writeFileSync(path, JSON.stringify({ state, audio }), 'utf8');
    try {
      const ticket = await cloud.call('importUploadTicket', { personId: job.personId, requestId: job.requestId });
      const uploaded = await require('./cloudUpload').upload(ticket, path);
      await cloud.call('importLegacy', { personId: job.personId, requestId: job.requestId, fileID: uploaded.fileID });
      job.done = true; vault.write(key, job);
    } finally { try { fs.unlinkSync(path); } catch (e) {} }
  }
  await account.refresh(); await account.select(familyId, job.personId); return job.personId;
}
module.exports = { migrate };
