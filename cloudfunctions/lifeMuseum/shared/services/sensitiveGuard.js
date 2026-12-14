// Shared security & compliance validators copied to cloud function via scripts/build-cloud.js.

const PRIVATE_MEMO_RULES = [
  {
    pattern: /(?:密码|口令|登录码|支付码|开机码|pin码|password|passcode|passwd)/i,
    reason: '线索备忘严禁记录密码或口令，仅可记录存放位置或线索。'
  },
  {
    pattern: /(?:私钥|助记词|恢复短语|seed\s*phrase|private\s*key|mnemonic|-----BEGIN[\s\S]*KEY-----)/i,
    reason: '线索备忘严禁记录私钥或助记词。'
  },
  {
    pattern: /(?:银行卡号|储蓄卡号|信用卡号|卡号|cvv|安全码|网银|u盾)/i,
    reason: '线索备忘严禁记录银行卡号或网银凭据。'
  },
  {
    pattern: /(?:\b(?:\d[\s-]?){16,19}\b|\b[0-9a-fA-F]{64}\b)/,
    reason: '检测到疑似银行卡号或密钥长串，请删除后仅保留位置线索。'
  },
  {
    pattern: /(?:[¥￥$]\s*\d|\d[\d,.]*\s*(?:万元|亿元|元|块钱|美元|港币)|(?:存款|余额|资产总额|金额)\s*[:：]?\s*\d)/i,
    reason: '线索备忘严禁记录具体金额或余额，请仅填写存放位置与线索。'
  }
];

const FAMILY_HALL_CREDENTIAL_RULES = [
  {
    pattern: /(?:居民身份证|身份证原件|身份证正反面|身份证号|身份证照片|身份证)/i,
    reason: '家庭资料库仅收录老奖状、老毕业证、家书等纪念物，不收现行身份证。'
  },
  {
    pattern: /(?:房产证|不动产权证|不动产证|房屋所有权证|土地使用证|现行户口本|户口簿原件)/i,
    reason: '家庭资料库仅收录纪念凭证，不收现行房产证、不动产权证或户口本。'
  },
  {
    pattern: /(?:银行卡|储蓄卡|信用卡|护照号|驾驶证号|社保卡|社会保障卡)/i,
    reason: '家庭资料库不收录现行金融或个人法定证照。'
  },
  {
    pattern: /\b[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/,
    reason: '检测到疑似身份证号码，请移除敏感证件号后再保存。'
  }
];

function checkPrivateMemoSafe(text) {
  const raw = String(text || '');
  for (const rule of PRIVATE_MEMO_RULES) {
    if (rule.pattern.test(raw)) return { ok: false, reason: rule.reason };
  }
  return { ok: true, reason: '' };
}

function checkFamilyHallCredentialSafe(text) {
  const raw = String(text || '');
  for (const rule of FAMILY_HALL_CREDENTIAL_RULES) {
    if (rule.pattern.test(raw)) return { ok: false, reason: rule.reason };
  }
  return { ok: true, reason: '' };
}

module.exports = { checkPrivateMemoSafe, checkFamilyHallCredentialSafe };
