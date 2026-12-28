import { Global, Module } from '@nestjs/common';
import { DB_TOKEN, getDb } from './client';

@Global()
@Module({
  providers: [
    {
      provide: DB_TOKEN,
      useFactory: () => getDb(),
    },
  ],
  exports: [DB_TOKEN],
})
export class DatabaseModule {}
