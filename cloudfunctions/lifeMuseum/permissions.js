function permissionFor(member, head, userId) {
  if (!member || !head) return 'none';
  if (head.ownerId ? head.ownerId === userId : (member.ownsLegacyArchives === undefined ? member.role === 'owner' : member.ownsLegacyArchives)) return 'owner';
  const grant = (member.grants || {})[head.id];
  return grant === 'edit' || grant === 'contribute' ? 'contribute' : grant === 'view' ? 'view' : 'none';
}
function storyOwner(member, head, userId) {
  if (!member || !head) return false;
  if (head.claimedBy) return head.claimedBy === userId;
  return member.personId === head.id || permissionFor(member, head, userId) === 'owner';
}
module.exports = { permissionFor, storyOwner };
