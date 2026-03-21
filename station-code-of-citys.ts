import { cli, Strategy } from '@jackwener/opencli/registry';
import { queryCityMainCodes } from './utils.js';

cli({
  site: '12306',
  name: 'station-code-of-citys',
  description: '查询城市代表车站的 station_code（支持 | 分隔多个城市）',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'citys', type: 'str', required: true, help: '城市名，多个用 | 分隔，例如 北京|上海' },
  ],
  columns: ['query', 'city', 'station_name', 'station_code', 'error'],
  func: async (_page, kwargs) => {
    return queryCityMainCodes(String(kwargs.citys ?? ''));
  },
});
