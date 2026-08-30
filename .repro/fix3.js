const fs = require('fs');
let s = fs.readFileSync('src/index.ts', 'utf8');

// Find the CORRECT generate-spec block (the one with "Auto-spec generation" comment)
const genSpecStart = s.indexOf('// v0.4.0: Auto-spec generation');
if (genSpecStart === -1) {
  console.error('Comment not found');
  process.exit(1);
}
const blockStart = s.indexOf('if (options.generateSpec) {', genSpecStart);
if (blockStart === -1) {
  console.error('Block start not found');
  process.exit(1);
}

// Find the end of the block
let braceCount = 0;
let pos = blockStart;
let inBlock = false;
while (pos < s.length) {
  if (s[pos] === '{') {
    braceCount++;
    inBlock = true;
  } else if (s[pos] === '}') {
    braceCount--;
    if (inBlock && braceCount === 0) break;
  }
  pos++;
}
const blockEnd = pos + 1;

console.log('blockStart:', blockStart, 'blockEnd:', blockEnd);

// Find the commander option for --abom-output
const abomOutputIdx = s.indexOf(".option('--abom-output <path>'");
const abomOutputLineEnd = s.indexOf(';', abomOutputIdx) + 1;

// Build new content
let result = s.slice(0, abomOutputLineEnd);
result += "\n  program.option('--output <file>', 'Write generated OpenAPI spec to a file (used with --generate-spec)');";
result += s.slice(abomOutputLineEnd, blockStart);
result += "if (options.generateSpec) {\n    logger.info('Generating OpenAPI spec from scanned routes...');\n    const spec = generateSpec(scannedRoutes, 'shadowaudit Generated API', PKG_VERSION);\n    writeAbomIfRequested([]);\n    console.log = origConsoleLog;\n    if (options.output) {\n      fs.writeFileSync(options.output, spec);\n      logger.info('OpenAPI spec written to ' + options.output);\n    } else {\n      console.log(spec);\n    }\n    await earlyExit(0);\n  }";
result += s.slice(blockEnd);

fs.writeFileSync('src/index.ts', result);
console.log('Fix #3 applied');
