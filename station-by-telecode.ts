import { cli, Strategy } from '@jackwener/opencli/registry';
import { queryStationByTelecode } from './utils.js';

cli({
  site: '12306',
  name: 'station-by-telecode',
  description: '按 telecode 查询车站详情',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'telecode', type: 'str', required: true, help: '站点 telecode（一般3位字母）' },
  ],
  columns: ['station_name', 'station_code', 'city', 'station_pinyin', 'station_short', 'station_id'],
  func: async (_page, kwargs) => {
    return [await queryStationByTelecode(String(kwargs.telecode ?? ''))];
  },
});
