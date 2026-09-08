const os = require("node:os");

// Some Windows environments can make Node's uv_os_get_passwd call fail before
// tsx starts. Keep the workaround narrowly scoped to that platform failure.
if (process.platform === "win32") {
  const originalUserInfo = os.userInfo.bind(os);

  try {
    originalUserInfo();
  } catch (error) {
    const isWindowsUserInfoFailure =
      error?.code === "ERR_SYSTEM_ERROR" &&
      error?.info?.syscall === "uv_os_get_passwd";

    if (!isWindowsUserInfoFailure) throw error;

    os.userInfo = () => ({
      uid: -1,
      gid: -1,
      username: process.env.USERNAME || "account-manager-user",
      homedir: process.env.USERPROFILE || os.homedir(),
      shell: null,
    });
  }
}
