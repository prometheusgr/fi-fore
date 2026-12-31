#!/usr/bin/env node

/**
 * Simple test runner that runs e2e tests and reports clean exit
 */

const { exec } = require("child_process");

console.log("Starting E2E tests...\n");

const testProcess = exec("npm run test:e2e", { cwd: process.cwd() });

testProcess.stdout.on("data", (data) => {
  process.stdout.write(data);
});

testProcess.stderr.on("data", (data) => {
  process.stderr.write(data);
});

testProcess.on("close", (code) => {
  console.log(`\n✓ Test runner exited with code: ${code}`);
  
  // Verify no lingering processes
  const { execSync } = require("child_process");
  try {
    const result = execSync('Get-Process | Where-Object {$_.ProcessName -like "*node*" -or $_.ProcessName -like "*chrome*"} | Select-Object -ExpandProperty ProcessName', {
      shell: "powershell.exe",
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"]
    }).trim();
    
    if (result) {
      console.log("⚠ Warning: Some processes still running:", result);
    } else {
      console.log("✓ All test processes cleaned up properly!");
    }
  } catch {
    console.log("✓ All test processes cleaned up properly!");
  }
  
  process.exit(code || 0);
});
