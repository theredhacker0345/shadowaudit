const fs = require('fs');
let s = fs.readFileSync('src/index.ts', 'utf8');

// Remove the duplicate hasPythonDep inside detectFramework (the second one)
s = s.replace(
  /\n\s*function hasPythonDep\(content: string, dep: string\): boolean \{[\s\S]*?return false;\n  \}\n\n\s*const reqPath = path\.join\(dir, 'requirements\.txt'\);/,
  "\n  const reqPath = path.join(dir, 'requirements.txt');"
);

fs.writeFileSync('src/index.ts', s);
console.log('Duplicate removed');
