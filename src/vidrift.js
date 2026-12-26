// Empty slot since 2026-12-25: Vidrift stopped working (it had links for 2 of 12 titles). The plugin stays listed so a new source can take
// its place under the same key: write the new getStreams here and update its name, host, description and version in build.mjs.
async function getStreams() {
  return [];
}

module.exports = { getStreams };
