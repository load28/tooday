import sys
rate,lat=sys.argv[1:3]
p='scripts/chrome.ts'; s=open(p).read()
s=s.replace("  await send('Page.addScriptToEvaluateOnNewDocument'","  await send('Network.enable');\n  await send('Network.setCacheDisabled', { cacheDisabled: true });\n  await send('Emulation.setCPUThrottlingRate', { rate: %s });\n  await send('Network.emulateNetworkConditions', { offline: false, latency: %s, downloadThroughput: -1, uploadThroughput: -1 });\n  await send('Page.addScriptToEvaluateOnNewDocument'"%(rate,lat),1)
open(p,'w').write(s)
