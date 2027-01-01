import { MealDish } from '../types/school';

const EXCLUDED_SIDE_PATTERN =
  /(김치|깍두기|동치미|단무지|무생채|무말랭이|장아찌|피클|나물|숙주|시금치|콩나물|취나물|고사리|도라지|우유|요구르트|야쿠르트|요플레|두유|생수|보리차|옥수수차|상추쌈|쌈장|배추쌈|구운김|조미김|도시락김|김자반|어린잎|양배추샐러드|그린샐러드|콘샐러드|방울토마토|오이무침|부추무침|도토리묵|연근조림|감자채볶음|어묵볶음|멸치볶음|진미채)/;

const SPECIAL_RICE_OR_SOUP_PATTERN =
  /(볶음밥|비빔밥|덮밥|김밥|주먹밥|카레라이스|오므라이스|하이라이스|유부초밥|초밥|삼계탕|갈비탕|부대찌개|닭볶음탕|육개장|감자탕|순대국|설렁탕|곰탕|추어탕|차돌된장찌개|김치찌개|순두부찌개)/;

const PLAIN_RICE_OR_SOUP_PATTERN = /(밥|죽|국|탕|찌개|스프|장국)$/;

const MAIN_DISH_PATTERN =
  /(돈까스|돈가스|까스|치즈까스|치킨|닭강정|찜닭|닭갈비|닭봉|닭다리|닭구이|불고기|제육|갈비|삼겹|보쌈|수육|오리|스테이크|함박|떡갈비|탕수육|유린기|깐풍|크림새우|칠리새우|새우튀김|새우|강정|구이|찜|훈제|바비큐|바베큐|립|폭립|파스타|스파게티|피자|떡볶이|라볶이|라면|우동|짜장|짬뽕|국수|냉면|칼국수|수제비|만두|햄버거|버거|샌드위치|토스트|핫도그|소시지|미트볼|카레|잡채|고등어|삼치|갈치|연어|장어|임연수|생선|가자미|코다리|오징어|낙지|쭈꾸미|주꾸미|로제|그라탕|리조또|타코|부리또|샤브|전복|에그스크램블|스크램블|계란말이|달걀말이|튀김|전|부침|까르보|크로켓|고로케|너겟|텐더|윙|봉|볶음밥|비빔밥|덮밥|김밥|오므라이스|유부초밥|초밥|갈비탕|삼계탕|부대찌개|육개장|닭곰탕|차돌된장찌개|간장조림|조림|볶음)/;

/**
 * 급식 식단 중 메인/중요 메뉴(고기·생선·튀김·특식·일품요리 등)인지 판별합니다.
 */
export function isImportantMealDish(name: string): boolean {
  const clean = name.replace(/\s+/g, '');
  if (!clean) return false;

  if (EXCLUDED_SIDE_PATTERN.test(clean)) {
    return false;
  }

  if (SPECIAL_RICE_OR_SOUP_PATTERN.test(clean)) {
    return true;
  }

  // 일반 잡곡밥·현미밥·미역국·콩나물국 등은 메인에서 제외
  if (PLAIN_RICE_OR_SOUP_PATTERN.test(clean) && !/(카레|짜장|하이라이스|불고기|치킨|돈까스)/.test(clean)) {
    return false;
  }

  return MAIN_DISH_PATTERN.test(clean);
}

/**
 * 한 끼 식단에서 강조 표시할 중요 메뉴 인덱스를 계산합니다.
 */
export function getImportantDishIndices(dishes: MealDish[]): Set<number> {
  const indices = new Set<number>();
  dishes.forEach((dish, idx) => {
    if (isImportantMealDish(dish.name)) {
      indices.add(idx);
    }
  });
  return indices;
}
