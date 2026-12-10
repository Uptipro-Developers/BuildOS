try {
  await import("./build_attendance.mjs");
} catch (error) {
  console.error(`BUILD_ERROR: ${error?.message ?? error}`);
  process.exitCode = 1;
}
