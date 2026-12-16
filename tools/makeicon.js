// Renders assets/icon.svg to PNG sizes used by the app + installer.
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'assets', 'icon.svg'), 'utf8');

function render(size, outName) {
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: size } });
  const png = r.render().asPng();
  fs.writeFileSync(path.join(root, 'assets', outName), png);
  console.log('wrote assets/' + outName + ' (' + size + 'px, ' + png.length + ' bytes)');
}

render(1024, 'icon.png');
render(256, 'icon-256.png');
