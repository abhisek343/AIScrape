import { Log, LogCollector, LogFunction, LogLevel, LogLevels } from '@/types/log';

export function createLogCollector(onLog?: (log: Log) => void): LogCollector {
  const logs: Log[] = [];

  const getAll = () => logs;

  const logFunctions = {} as Record<LogLevel, LogFunction>;
  LogLevels.forEach(
    (level) =>
      (logFunctions[level] = (message: string) => {
        const entry: Log = { message, level, timestamp: new Date() };
        logs.push(entry);
        onLog?.(entry);
      })
  );

  return {
    getAll,
    ...logFunctions,
  };
}
