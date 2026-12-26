'use strict';

// 由服务端决定是否接受提交；前端只用相同规则显示状态。
function collectionState(item, now = Date.now()) {
  if (item.status === 'draft') return 'draft';
  if (item.status === 'closed') return 'closed';
  if (item.startsAt && now < Date.parse(item.startsAt)) return 'scheduled';
  if (item.endsAt && now >= Date.parse(item.endsAt)) return 'ended';
  if (item.responseLimit > 0 && (item.responseIndex?.count() ?? item.results?.length) >= item.responseLimit) return 'full';
  return 'open';
}

if (typeof module !== 'undefined') module.exports = { collectionState };
