import { cli, Strategy } from '@jackwener/opencli/registry';
import { ensureDateNotPast, enrichTicketDate, queryTickets, validateSortFlag } from './utils.js';

cli({
  site: '12306',
  name: 'tickets',
  description: '查询 12306 直达余票',
  domain: '12306.cn',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [
    { name: 'date', type: 'str', required: true, help: '日期，YYYY-MM-DD' },
    { name: 'from', type: 'str', required: true, help: '出发站/城市（中文）或站点编码' },
    { name: 'to', type: 'str', required: true, help: '到达站/城市（中文）或站点编码' },
    { name: 'train_type', type: 'str', default: '', help: '车次前缀过滤，如 G/D/Z/T/K' },
    { name: 'train_filter_flags', type: 'str', default: '', help: '车次过滤标志：GDZTKOFS，可组合' },
    { name: 'earliest_start_time', type: 'int', default: 0, help: '最早出发小时（0-24）' },
    { name: 'latest_start_time', type: 'int', default: 24, help: '最晚出发小时（0-24）' },
    { name: 'sort_flag', type: 'str', default: '', help: '排序标志：startTime | arriveTime | duration' },
    { name: 'sort_reverse', type: 'bool', default: false, help: '是否反向排序' },
    { name: 'limit', type: 'int', default: 20, help: '返回数量限制（0=不限制）' },
  ],
  columns: ['train_code', 'from', 'to', 'start_date', 'start_time', 'arrive_date', 'arrive_time', 'duration', 'swz', 'zy', 'ze', 'rw', 'yw', 'yz', 'wz'],
  func: async (_page, kwargs) => {
    const date = String(kwargs.date ?? '');
    ensureDateNotPast(date);

    const sortFlag = String(kwargs.sort_flag ?? '');
    validateSortFlag(sortFlag);

    const rows = await queryTickets({
      date,
      from: String(kwargs.from ?? ''),
      to: String(kwargs.to ?? ''),
      limit: Number(kwargs.limit ?? 20),
      train_type: String(kwargs.train_type ?? ''),
      trainFilterFlags: String(kwargs.train_filter_flags ?? ''),
      earliestStartTime: Number(kwargs.earliest_start_time ?? 0),
      latestStartTime: Number(kwargs.latest_start_time ?? 24),
      sortFlag,
      sortReverse: Boolean(kwargs.sort_reverse ?? false),
    });

    return enrichTicketDate(rows);
  },
});
