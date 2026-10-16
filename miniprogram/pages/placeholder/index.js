Page({ data: { title: '' }, onLoad(q) { this.setData({ title: decodeURIComponent(q.title || '更多功能') }); } });
