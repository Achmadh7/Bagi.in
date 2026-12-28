import { Global, Module } from '@nestjs/common';
import { DB_TOKEN, getDb } from './client.js';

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
