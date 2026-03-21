import { cli, Strategy } from '@jackwener/opencli/registry';
import { queryStationCodesByNames } from './utils.js';

cli({
  site: '12306',
  name: 'station-code-by-names',
  description: '按车站名查询 station_code（支持 | 分隔多个车站）',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'names', type: 'str', required: true, help: '车站名，多个用 | 分隔，例如 北京南|上海虹桥' },
  ],
  columns: ['query', 'city', 'station_name', 'station_code', 'error'],
  func: async (_page, kwargs) => {
    return queryStationCodesByNames(String(kwargs.names ?? ''));
  },
});
