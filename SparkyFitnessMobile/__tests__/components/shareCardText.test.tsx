import { parse } from 'react-native-svg';
import { renderShareCardSvg, unescapeXml } from '@workspace/shared';

it('draws a name with special characters as typed', () => {
  const name = 'Mac & "Cheese" <3';
  const svg = renderShareCardSvg(
    { title: name },
    { size: 'post', background: 'dark' }
  );
  const texts: string[] = [];
  parse(svg, (root) => {
    const walk = (node: typeof root) =>
      node.children.forEach((child) =>
        typeof child === 'string' ? texts.push(unescapeXml(child)) : walk(child)
      );
    walk(root);
    return root;
  });
  expect(texts).toContain(name);
});
