// Empty slot since 2026-12-25: VidBolt stopped working (it answers 403 to every request). The plugin stays listed so a new source can take
// its place under the same key: write the new getStreams here and update its name, host, description and version in build.mjs.
async function getStreams() {
  return [];
}

module.exports = { getStreams };
