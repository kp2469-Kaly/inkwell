import { useEffect, useState } from 'react';

const parse = () => {
  const match = /^#\/doc\/([\w-]+)/.exec(window.location.hash);
  return match ? { name: 'doc', id: match[1] } : { name: 'home' };
};

export function useHashRoute() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export const navigate = (path) => { window.location.hash = path; };
