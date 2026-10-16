const cloud = require('./cloudClient');
// 管理端存储关闭客户端直接访问，云函数只签发当前用户指定暂存对象的上传凭证。
async function upload(ticket, filePath) {
  if (!ticket || !/^https:\/\//.test(ticket.url || '') || !ticket.fileID || !ticket.token || !ticket.authorization) throw cloud.error('UPLOAD_FAILED', '上传凭证无效，请重新同步');
  const content = wx.getFileSystemManager().readFileSync(filePath);
  await new Promise((resolve, reject) => wx.request({
    url: ticket.url, method: 'PUT', data: content, timeout: 110000,
    header: { Authorization: ticket.authorization, 'x-cos-security-token': ticket.token, 'x-cos-meta-fileid': ticket.cosFileID, 'content-type': 'application/octet-stream' },
    success(r) { if (r.statusCode >= 200 && r.statusCode < 300) resolve(); else reject(cloud.error('UPLOAD_FAILED', '素材上传未完成，请重试；本机原件仍保留')); },
    fail() { reject(cloud.error('UPLOAD_FAILED', '素材上传失败，请检查网络及 request 合法域名；本机原件仍保留')); }
  }));
  return { fileID: ticket.fileID };
}
module.exports = { upload };
