import { cli, Strategy } from '@jackwener/opencli/registry';
import { ensureDateNotPast, queryTrainRouteStations } from './utils.js';

cli({
  site: '12306',
  name: 'train-route-stations',
  description: '查询指定车次在某日的经停站信息',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'train_code', type: 'str', required: true, help: '车次编号，例如 G1033' },
    { name: 'depart_date', type: 'str', required: true, help: '出发日期 YYYY-MM-DD' },
  ],
  columns: ['station_name', 'station_train_code', 'arrive_time', 'start_time', 'duration', 'arrive_day'],
  func: async (_page, kwargs) => {
    const departDate = String(kwargs.depart_date ?? '');
    ensureDateNotPast(departDate);
    return queryTrainRouteStations(String(kwargs.train_code ?? ''), departDate);
  },
});
