import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const loadFixtureLines = 8000;

export async function createStepLoadFixture() {
  const template = await readFile(new URL('../examples/step/translated-line.step', import.meta.url), 'utf8');
  const curves = ['#16'];
  const entities = [];
  for (let index = 1; index < loadFixtureLines; index++) {
    const id = 1000 + index * 4;
    const x = 10 + (index % 80) * 105;
    const y = 20 + Math.floor(index / 80) * 8;
    curves.push(`#${id}`);
    entities.push(
      `#${id} = TRIMMED_CURVE('',#${id + 1},(#${id + 2},PARAMETER_VALUE(0.)),(#${id + 3},PARAMETER_VALUE(100.)),.T.,.PARAMETER.);`,
      `#${id + 1} = LINE('',#${id + 2},#19);`,
      `#${id + 2} = CARTESIAN_POINT('',(${x}.,${y}.,30.));`,
      `#${id + 3} = CARTESIAN_POINT('',(${x + 100}.,${y}.,30.));`,
    );
  }
  return Buffer.from(template.replace("GEOMETRIC_CURVE_SET('',(#16));", `GEOMETRIC_CURVE_SET('',(${curves.join(',\n')}));`)
    .replace('\nENDSEC;\nEND-ISO-10303-21;', `\n${entities.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.stdout.write(await createStepLoadFixture());
}
