import { cli, Strategy } from '@jackwener/opencli/registry';
import { queryStationsInCity } from './utils.js';

cli({
  site: '12306',
  name: 'stations-code-in-city',
  description: '查询城市下所有车站及 station_code',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'city', type: 'str', required: true, help: '中文城市名，例如 北京、上海' },
  ],
  columns: ['city', 'station_name', 'station_code'],
  func: async (_page, kwargs) => {
    return queryStationsInCity(String(kwargs.city ?? ''));
  },
});
