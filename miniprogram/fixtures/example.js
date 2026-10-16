// 仅在用户主动点击“加载演示样例”后使用，绝不是 AI 接口的兜底结果。
module.exports = {
  key: 'moving-and-work-v1', title: '搬家与工作的那一年（示例）',
  text: '1986年前后，我们从乡下搬到县城，我开始在粮站工作。\n\n小时候我跟外婆住过一阵，那是很快乐的日子。',
  events: [
    { title: '搬到县城', time: { raw: '1986年前后', precision: 'year', approximate: true, startYear: 1986, endYear: null, month: null, day: null }, location: '县城', type: '迁居', people: [], summary: '从乡下搬到县城。', evidenceQuote: '1986年前后，我们从乡下搬到县城', issues: [] },
    { title: '开始在粮站工作', time: { raw: '1986年前后', precision: 'year', approximate: true, startYear: 1986, endYear: null, month: null, day: null }, location: '粮站', type: '工作', people: [], summary: '开始在粮站工作。', evidenceQuote: '1986年前后，我们从乡下搬到县城，我开始在粮站工作', issues: [] },
    { title: '小时候与外婆同住', time: { raw: '小时候', precision: 'unknown', approximate: true, startYear: null, endYear: null, month: null, day: null }, location: null, type: '成长', people: ['外婆'], summary: '小时候跟外婆住过一阵。', evidenceQuote: '小时候我跟外婆住过一阵', issues: ['具体年份和地点待补充。'] }
  ]
};
