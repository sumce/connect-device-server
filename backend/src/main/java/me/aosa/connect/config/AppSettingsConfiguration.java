package me.aosa.connect.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

@Configuration(proxyBeanMethods = false)
public class AppSettingsConfiguration {

    @Bean
    public AppSettings appSettings(Environment environment) {
        return ConfigLoader.load(name -> environment.getProperty(name));
    }
}
