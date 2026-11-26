import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello(): string {
    return 'Nexiora Signal API';
  }

  getHealth() {
    return {
      status: 'ok',
      service: 'nexiora-signal-api',
      timestamp: new Date().toISOString(),
    };
  }
}
