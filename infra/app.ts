import * as cdk from 'aws-cdk-lib';
import * as gateway from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpServiceDiscoveryIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { DockerImageAsset, Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import { DnsRecordType } from 'aws-cdk-lib/aws-servicediscovery';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';

const API_PORT = 3000;
const CLIENT_IP_HEADER = 'x-client-ip';

/** deploy.sh saves these in Parameter Store. Never put a value in this file. */
const SECRETS = [
  'DATABASE_URL',
  'REDIS_URL',
  'JWT_SECRET',
  'TOTP_ENCRYPTION_KEY',
  'CREDENTIALS_ENCRYPTION_KEY',
  'BREVO_API_KEY',
  'BREVO_SENDER_EMAIL',
  'BREVO_SENDER_NAME',
];

const app = new cdk.App();
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

/** Uploaded once, in the AWS console: lets GitHub deploy. */
function createAccountStack() {
  const stack = new cdk.Stack(app, 'PangaAccount', { env });

  const subject = new cdk.CfnParameter(stack, 'GitHubSubject', {
    description: 'What GitHub calls the main branch. CI prints it',
    allowedPattern: 'repo:[^*]+:ref:refs/heads/main',
  });

  // GitHub proves who it is with a short-lived token, so it needs no AWS key.
  const github = new iam.CfnOIDCProvider(stack, 'GitHub', {
    url: 'https://token.actions.githubusercontent.com',
    clientIdList: ['sts.amazonaws.com'],
  });
  const role = new iam.Role(stack, 'DeployRole', {
    assumedBy: new iam.WebIdentityPrincipal(github.attrArn, {
      StringEquals: {
        'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
        // Only this repository, and only its main branch.
        'token.actions.githubusercontent.com:sub': subject.valueAsString,
      },
    }),
  });
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ['sts:AssumeRole'],
      // The roles that `cdk bootstrap` made for deploying.
      resources: [`arn:aws:iam::${stack.account}:role/cdk-*`],
    }),
  );
  role.addToPolicy(
    new iam.PolicyStatement({
      actions: ['ssm:PutParameter'],
      resources: [
        stack.formatArn({
          service: 'ssm',
          resource: 'parameter',
          resourceName: 'panga/*',
        }),
      ],
    }),
  );
  new cdk.CfnOutput(stack, 'DeployRoleArn', { value: role.roleArn });
}

/** Deployed by GitHub after every push to main that passes the tests. */
function createAppStack() {
  const stack = new cdk.Stack(app, 'Panga', { env });

  // Public subnets only. Private ones need a NAT gateway, which costs more
  // than everything else together. The security groups keep visitors out.
  const vpc = new ec2.Vpc(stack, 'Vpc', {
    maxAzs: 2,
    natGateways: 0,
    subnetConfiguration: [
      { name: 'public', subnetType: ec2.SubnetType.PUBLIC },
    ],
  });
  const cluster = new ecs.Cluster(stack, 'Cluster', {
    vpc,
    defaultCloudMapNamespace: { name: 'panga.local' },
  });
  const image = ecs.ContainerImage.fromDockerImageAsset(
    new DockerImageAsset(stack, 'Image', {
      directory: '.',
      platform: Platform.LINUX_ARM64, // cheaper than x86
    }),
  );
  const secrets = Object.fromEntries(
    SECRETS.map((name) => [
      name,
      ecs.Secret.fromSsmParameter(
        StringParameter.fromSecureStringParameterAttributes(stack, name, {
          parameterName: `/panga/${name}`,
        }),
      ),
    ]),
  );

  const createTask = (
    name: string,
    memoryLimitMiB: number,
    container: Partial<ecs.ContainerDefinitionOptions>,
  ) => {
    const task = new ecs.FargateTaskDefinition(stack, `${name}Task`, {
      cpu: 256, // a quarter of a processor
      memoryLimitMiB,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64 },
    });
    task.addContainer(name, {
      image,
      secrets,
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: name,
        logRetention: RetentionDays.ONE_MONTH,
      }),
      // Passes on the signal to stop. The worker would ignore it otherwise.
      linuxParameters: new ecs.LinuxParameters(stack, `${name}Linux`, {
        initProcessEnabled: true,
      }),
      ...container,
    });
    return task;
  };

  const linkGroup = new ec2.SecurityGroup(stack, 'LinkGroup', { vpc });
  const apiGroup = new ec2.SecurityGroup(stack, 'ApiGroup', { vpc });
  apiGroup.addIngressRule(
    linkGroup,
    ec2.Port.tcp(API_PORT),
    'Only API Gateway may call the API',
  );

  const shared = {
    cluster,
    desiredCount: 1,
    // Starts the new version before it stops the old one.
    minHealthyPercent: 100,
    // Goes back to the old version if the new one doesn't start.
    circuitBreaker: { rollback: true },
    assignPublicIp: true, // to reach the internet without a NAT gateway
  };

  const api = new ecs.FargateService(stack, 'Api', {
    ...shared,
    securityGroups: [apiGroup],
    // Checking one password takes 128 MB, so half a GB isn't enough.
    taskDefinition: createTask('Api', 1024, {
      portMappings: [{ containerPort: API_PORT }],
      environment: { CLIENT_IP_HEADER },
      healthCheck: {
        command: [
          'CMD-SHELL',
          `wget -qO- http://127.0.0.1:${API_PORT}/health || exit 1`,
        ],
        startPeriod: cdk.Duration.seconds(60),
      },
    }),
    // API Gateway needs the port too, which only SRV records have.
    cloudMapOptions: {
      name: 'api',
      dnsRecordType: DnsRecordType.SRV,
      containerPort: API_PORT,
    },
  });
  new ecs.FargateService(stack, 'Worker', {
    ...shared,
    taskDefinition: createTask('Worker', 512, {
      command: ['node', 'dist/worker.js'],
    }),
  });

  const httpApi = new gateway.HttpApi(stack, 'Gateway', {
    createDefaultStage: false,
    defaultIntegration: new HttpServiceDiscoveryIntegration(
      'ApiIntegration',
      api.cloudMapService!,
      {
        vpcLink: new gateway.VpcLink(stack, 'Link', {
          vpc,
          subnets: { subnetType: ec2.SubnetType.PUBLIC },
          securityGroups: [linkGroup],
        }),
        parameterMapping: new gateway.ParameterMapping().overwriteHeader(
          CLIENT_IP_HEADER,
          gateway.MappingValue.contextVariable('identity.sourceIp'),
        ),
      },
    ),
  });
  httpApi.addStage('Stage', {
    stageName: '$default',
    autoDeploy: true,
    // Limits the bill if someone floods us.
    throttle: { rateLimit: 50, burstLimit: 100 },
  });
  new cdk.CfnOutput(stack, 'Url', { value: httpApi.apiEndpoint });
}

createAccountStack();
createAppStack();
