declare namespace SwaggerUIOAuthSchemes {
  /** The options of `initOAuth`. */
  interface OAuthConfig {
    clientId?: string;
    /** Everyone who can open the page can read this. Only for local development. */
    clientSecret?: string;
    realm?: string;
    appName?: string;
    scopeSeparator?: string;
    scopes?: string | string[];
    additionalQueryStringParams?: Record<string, string>;
    useBasicAuthenticationWithAccessCodeGrant?: boolean;
    usePkceWithAuthorizationCodeGrant?: boolean;
  }
  type Flow = 'implicit' | 'password' | 'clientCredentials' | 'authorizationCode';
  interface SchemeConfig extends OAuthConfig {
    /** Settings for one flow. They win over the settings of the scheme. */
    flows?: { [F in Flow]?: OAuthConfig };
  }
  /** What `initOAuth` accepts with this plugin. */
  interface Config extends OAuthConfig {
    /** Settings by the name of the security scheme in the API definition. */
    schemes?: Record<string, SchemeConfig>;
  }
}

/** Pass this to the `plugins` option of Swagger UI. */
declare function SwaggerUIOAuthSchemes(system: any): any;
export = SwaggerUIOAuthSchemes;
