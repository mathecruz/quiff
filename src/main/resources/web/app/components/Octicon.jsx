// GitHub's Octicons. Named imports from the JSON let esbuild bundle only the icons used here.
import {
  'chevron-down' as chevronDown,
  'chevron-right' as chevronRight,
  'comment-discussion' as commentDiscussion,
  crosshairs,
  file,
  'file-directory-fill' as folder,
  'file-directory-open-fill' as folderOpen,
  sync,
  x,
} from '@primer/octicons/build/data.json';

export const icons = { chevronDown, chevronRight, commentDiscussion, crosshairs, file, folder, folderOpen, sync, x };

// Renders the 16px version in the current text color, so icons follow the light and dark themes.
export function Octicon({ icon, class: className = '' }) {
  const { width, path } = icon.heights[16];
  return (
    <svg class={('octicon ' + className).trim()} width={width} height="16" viewBox={`0 0 ${width} 16`} fill="currentColor"
      aria-hidden="true" dangerouslySetInnerHTML={{ __html: path }} />
  );
}
