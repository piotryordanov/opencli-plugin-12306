import { cli, Strategy } from '@jackwener/opencli/registry';
import { queryStationCodeRows } from './utils.js';

cli({
  site: '12306',
  name: 'station-code',
  description: '查询站点/城市对应的 12306 station code（支持 | 分隔多个查询）',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'query', type: 'str', required: true, help: '站点/城市名或站点编码，支持 | 分隔，如 北京|上海虹桥|BJP' },
  ],
  columns: ['query', 'station_name', 'station_code', 'city'],
  func: async (_page, kwargs) => {
    return queryStationCodeRows(String(kwargs.query ?? ''));
  },
});
