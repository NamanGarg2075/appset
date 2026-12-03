const section = document.querySelector('#download');
const links = [...section.querySelectorAll('.buttons a')];
const system = document.querySelector('#system');
const cpu = document.querySelector('#cpu');
const platforms = {
  macOS: ['Mac', 'Open the DMG, drag AppSet into Applications, then open it.', 'Find your chip under Apple menu → About This Mac.'],
  Windows: ['Windows', 'Run the Setup executable and follow the installer. Open AppSet from Start.', 'Check Settings → System → About → System type.'],
  Ubuntu: ['Ubuntu', 'Open the DEB with your software installer and choose Install. Launch AppSet from Applications.', 'Run uname -m. Choose ARM64 for aarch64 or x64 for x86_64.'],
  Fedora: ['Fedora', 'Open the RPM in Software and choose Install. Launch AppSet from Applications.', 'Run uname -m. Choose ARM64 for aarch64 or x64 for x86_64.']
};
function updateInstaller() {
  const url = cpu.value;
  const file = url.split('/').pop();
  const button = document.querySelector('#installer');
  button.href = url;
  button.textContent = 'Download .' + file.split('.').pop() + ' ↓';
  document.querySelector('#filename').textContent = file;
  document.querySelector('#guide').textContent = platforms[system.value][1];
  document.querySelector('#chiphelp').textContent = platforms[system.value][2];
}
function updateSystem() {
  cpu.replaceChildren();
  for (const link of links.filter(link => link.textContent.startsWith(platforms[system.value][0]))) {
    const arm = /arm64|aarch64/i.test(link.href);
    const label = system.value === 'macOS' ? (arm ? 'Apple silicon (ARM64)' : 'Intel (x64)') : (arm ? 'ARM64' : 'Intel / AMD (x64)');
    cpu.add(new Option(label, link.href));
  }
  updateInstaller();
}
if (/Windows/i.test(navigator.userAgent)) system.value = 'Windows';
system.onchange = updateSystem;
cpu.onchange = updateInstaller;
updateSystem();
section.querySelector('.buttons').style.display = 'none';
section.querySelector('.picker').hidden = false;
