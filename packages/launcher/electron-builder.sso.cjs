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
  deb: {
    ...build.deb,
    depends: [
      "libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6",
      "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0",
      "libasound2t64 | libasound2",
    ],
  },
  portable: { ...build.portable, artifactName: artifactName + "-portable.${ext}" },
}
