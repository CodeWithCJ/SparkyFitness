import { Navigate, useLocation } from 'react-router-dom';
import { parseMealShareCode } from '@workspace/shared';

/**
 * `/foods/shared-meal#<code>`, a meal share link. Hands the code to the Foods
 * page in route state and replaces the address, so the code is not left in
 * the address bar or in history.
 */
const SharedMealLink = () => {
  const { hash } = useLocation();
  return (
    <Navigate
      to="/foods"
      replace
      state={{ sharedMealCode: parseMealShareCode(hash) ?? '' }}
    />
  );
};

export default SharedMealLink;
