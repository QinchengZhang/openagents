// Build the self-hosted edition with electron-builder --config electron-builder.sso.cjs.
const { build } = require("./package.json")

const productName = "OpenAgents SSO"
const homepage = "https://github.com/QinchengZhang/openagents"
const artifactName = "OpenAgents-SSO-${version}-${os}-${arch}"

module.exports = {
  ...build,
  productName,
  appId: "io.github.qinchengzhang.openagents.sso",
  artifactName: artifactName + ".${ext}",
  extraMetadata: {
    name: "openagents-sso",
    productName,
    homepage,
    repository: { type: "git", url: homepage + ".git", directory: "packages/launcher" },
    openagentsSsoReleasesUrl: homepage + "/releases",
  },
  publish: null,
  mac: { ...build.mac, identity: "-", notarize: false },
  portable: { ...build.portable, artifactName: artifactName + "-portable.${ext}" },
}
